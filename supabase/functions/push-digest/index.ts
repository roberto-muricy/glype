// push-digest: resumo diário das notificações, por push.
//
// Chamada de hora em hora pelo pg_cron (migration 0016, invoke_push_digest).
// Em cada rodada:
//   1. confere os recibos dos envios anteriores (DeviceNotRegistered apaga o
//      token);
//   2. pega quem está às 19h no fuso do aparelho e tem novidade
//      (push_digest_candidates);
//   3. monta o texto (messages.ts) e envia pela API de push da Expo;
//   4. marca `notifications.pushed_at` e grava `push_log`.
//
// POST /push-digest
// Header: x-push-digest-secret: <PUSH_DIGEST_SECRET>
// Body (opcional):
//   { "dryRun": true }              monta as mensagens sem enviar nem marcar
//   { "userId": "<uuid>" }          só essa pessoa, em qualquer hora (teste)
//   { "hour": 21 }                  outra hora local (teste)
//
// Publicada com --no-verify-jwt, como as outras; quem autentica é o segredo.
// Secrets: PUSH_DIGEST_SECRET, EXPO_ACCESS_TOKEN.

import { jsonResponse, errorResponse } from '../_shared/cors.ts';
import { getServiceClient } from '../_shared/cache.ts';
import { buildDigest, type DigestItem } from './messages.ts';

declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void } | undefined;

const EXPO_SEND = 'https://exp.host/--/api/v2/push/send';
const EXPO_RECEIPTS = 'https://exp.host/--/api/v2/push/getReceipts';
const DIGEST_HOUR = 19;
const SEND_CHUNK = 100;      // limite da Expo por requisição
const RECEIPT_CHUNK = 1000;  // idem, para recibos
// A Expo pede para esperar antes de ler o recibo.
const RECEIPT_DELAY_MINUTES = 15;

interface Candidate {
  user_id: string;
  locale: string | null;
  tokens: { token: string; platform: string }[] | null;
  items: DigestItem[];
}

interface ExpoTicket {
  status: 'ok' | 'error';
  id?: string;
  message?: string;
  details?: { error?: string };
}

interface Options {
  dryRun: boolean;
  userId: string | null;
  hour: number;
}

function timingSafeEqual(a: string, b: string): boolean {
  const ea = new TextEncoder().encode(a);
  const eb = new TextEncoder().encode(b);
  if (ea.length !== eb.length) return false;
  let diff = 0;
  for (let i = 0; i < ea.length; i++) diff |= ea[i] ^ eb[i];
  return diff === 0;
}

function chunk<T>(list: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

async function expoPost<T>(url: string, body: unknown, accessToken: string): Promise<T> {
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(20_000),
  });
  const json = await res.json().catch(() => null);
  if (!res.ok || !json) {
    throw new Error(`expo http_${res.status}: ${JSON.stringify(json?.errors ?? json).slice(0, 300)}`);
  }
  return json.data as T;
}

// ─── 1. Recibos ───────────────────────────────────────────────

async function checkReceipts(accessToken: string) {
  const db = getServiceClient();
  const before = new Date(Date.now() - RECEIPT_DELAY_MINUTES * 60_000).toISOString();
  // Recibos ficam na Expo por 24h; mais velho que isso não adianta pedir.
  const after = new Date(Date.now() - 23 * 3600_000).toISOString();

  const { data: pending, error } = await db
    .from('push_log')
    .select('id, ticket_id, token')
    .not('ticket_id', 'is', null)
    .is('receipt_checked_at', null)
    .lt('created_at', before)
    .gt('created_at', after)
    .limit(RECEIPT_CHUNK);
  if (error) throw new Error(`push_log: ${error.message}`);
  if (!pending?.length) return { checked: 0, failed: 0 };

  const receipts = await expoPost<Record<string, ExpoTicket>>(
    EXPO_RECEIPTS,
    { ids: pending.map((p) => p.ticket_id) },
    accessToken,
  );

  const now = new Date().toISOString();
  let failed = 0;
  for (const row of pending) {
    const r = receipts[row.ticket_id as string];
    // Sem recibo ainda: tenta na próxima rodada.
    if (!r) continue;
    const receiptError = r.status === 'error' ? (r.details?.error ?? 'unknown') : null;
    if (receiptError) failed++;
    await db
      .from('push_log')
      .update({ receipt_status: r.status, receipt_error: receiptError, receipt_checked_at: now })
      .eq('id', row.id);
  }

  // DeviceNotRegistered no recibo: o app foi desinstalado.
  const gone = pending
    .filter((p) => receipts[p.ticket_id as string]?.details?.error === 'DeviceNotRegistered')
    .map((p) => p.token as string)
    .filter(Boolean);
  if (gone.length) {
    const { error: e } = await db.from('push_tokens').delete().in('token', gone);
    if (e) console.error('push_tokens', e.message);
  }

  return { checked: Object.keys(receipts).length, failed };
}

// ─── 2–4. Resumo ──────────────────────────────────────────────

async function runDigest(opts: Options, accessToken: string | null) {
  const db = getServiceClient();

  const { data, error } = await db.rpc('push_digest_candidates', {
    p_hour: opts.hour,
    p_user_id: opts.userId,
    p_limit: 500,
  });
  if (error) throw new Error(`push_digest_candidates: ${error.message}`);
  const candidates = (data ?? []) as Candidate[];

  interface Outgoing {
    userId: string;
    token: string;
    platform: string;
    message: { to: string; title?: string; body: string; sound: 'default'; data: Record<string, unknown> };
    kinds: string[];
    itemIds: string[];
  }

  const outgoing: Outgoing[] = [];
  for (const c of candidates) {
    const digest = buildDigest(c.items, c.locale);
    if (!digest) continue;
    for (const t of c.tokens ?? []) {
      outgoing.push({
        userId: c.user_id,
        token: t.token,
        platform: t.platform,
        kinds: digest.kinds,
        itemIds: c.items.map((i) => i.id),
        message: {
          to: t.token,
          ...(digest.title ? { title: digest.title } : {}),
          body: digest.body,
          sound: 'default',
          data: { path: '/notifications', types: digest.kinds },
        },
      });
    }
  }

  if (opts.dryRun) {
    return {
      dryRun: true,
      users: candidates.length,
      messages: outgoing.map((o) => ({
        platform: o.platform,
        title: o.message.title ?? null,
        body: o.message.body,
        kinds: o.kinds,
        items: o.itemIds.length,
      })),
    };
  }
  if (!accessToken) throw new Error('EXPO_ACCESS_TOKEN ausente');

  const logRows: Record<string, unknown>[] = [];
  const deliveredUsers = new Set<string>();
  const deadTokens: string[] = [];

  for (const batch of chunk(outgoing, SEND_CHUNK)) {
    let tickets: ExpoTicket[];
    try {
      tickets = await expoPost<ExpoTicket[]>(EXPO_SEND, batch.map((o) => o.message), accessToken);
    } catch (e) {
      // Lote inteiro recusado: registra e segue; as notificações continuam
      // pendentes, mas a hora das 19h dessas pessoas já passou.
      const msg = e instanceof Error ? e.message : String(e);
      for (const o of batch) {
        logRows.push({
          user_id: o.userId, token: o.token, platform: o.platform, kinds: o.kinds,
          item_count: o.itemIds.length, status: 'error', error: msg.slice(0, 500),
        });
      }
      continue;
    }

    batch.forEach((o, i) => {
      const t = tickets[i];
      const ok = t?.status === 'ok';
      const err = ok ? null : (t?.details?.error ?? t?.message ?? 'no_ticket');
      if (ok) deliveredUsers.add(o.userId);
      if (err === 'DeviceNotRegistered') deadTokens.push(o.token);
      logRows.push({
        user_id: o.userId, token: o.token, platform: o.platform, kinds: o.kinds,
        item_count: o.itemIds.length, status: ok ? 'ok' : 'error',
        error: err, ticket_id: ok ? t.id : null,
      });
    });
  }

  // Marca como enviado o que chegou a pelo menos um aparelho da pessoa.
  const pushedIds = [
    ...new Set(outgoing.filter((o) => deliveredUsers.has(o.userId)).flatMap((o) => o.itemIds)),
  ];
  const now = new Date().toISOString();
  for (const ids of chunk(pushedIds, 200)) {
    const { error: e } = await db.from('notifications').update({ pushed_at: now }).in('id', ids);
    if (e) console.error('pushed_at', e.message);
  }

  if (deadTokens.length) {
    const { error: e } = await db.from('push_tokens').delete().in('token', deadTokens);
    if (e) console.error('push_tokens', e.message);
  }

  for (const rows of chunk(logRows, 500)) {
    const { error: e } = await db.from('push_log').insert(rows);
    if (e) console.error('push_log', e.message);
  }

  return {
    users: candidates.length,
    delivered: deliveredUsers.size,
    sent: logRows.filter((r) => r.status === 'ok').length,
    errors: logRows.filter((r) => r.status === 'error').length,
    removedTokens: deadTokens.length,
  };
}

async function run(opts: Options) {
  const accessToken = Deno.env.get('EXPO_ACCESS_TOKEN') ?? null;
  const started = Date.now();
  let receipts: unknown = null;
  if (!opts.dryRun && accessToken) {
    try {
      receipts = await checkReceipts(accessToken);
    } catch (e) {
      // Recibo é só medição: não impede o envio do dia.
      receipts = { error: e instanceof Error ? e.message : String(e) };
    }
  }
  const digest = await runDigest(opts, accessToken);
  const result = { ...digest, receipts, ms: Date.now() - started };
  console.log('push-digest', JSON.stringify(result));
  return result;
}

Deno.serve(async (req: Request) => {
  if (req.method !== 'POST') return errorResponse('Método não suportado', 405);

  const secret = Deno.env.get('PUSH_DIGEST_SECRET');
  if (!secret) return errorResponse('Desligado', 503);
  const given = req.headers.get('x-push-digest-secret') ?? '';
  if (!timingSafeEqual(given, secret)) return errorResponse('Não autorizado', 401);

  const body = await req.json().catch(() => ({})) as Record<string, unknown>;
  const opts: Options = {
    dryRun: body.dryRun === true,
    userId: typeof body.userId === 'string' ? body.userId : null,
    hour: Number.isInteger(body.hour) ? (body.hour as number) : DIGEST_HOUR,
  };

  // Teste (dryRun ou userId) responde com o resultado. A rodada do cron
  // responde na hora e segue em segundo plano: o pg_net desiste em 10s.
  if (opts.dryRun || opts.userId || typeof EdgeRuntime === 'undefined') {
    try {
      return jsonResponse(await run(opts));
    } catch (e) {
      return errorResponse(e instanceof Error ? e.message : String(e), 500);
    }
  }

  EdgeRuntime.waitUntil(run(opts).catch((e) => console.error('push-digest', e)));
  return jsonResponse({ accepted: true }, 202);
});
