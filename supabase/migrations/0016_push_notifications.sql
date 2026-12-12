-- Glype · Migration 0016
-- Notificações push: resumo diário às 19h, no fuso do aparelho.
--
-- As notificações já existem (0005, 0007): triggers gravam follow, curtida e
-- comentário em `notifications`. Esta migration prepara o envio delas para
-- fora do app:
--   1. `push_tokens`, um token Expo por aparelho, gravado pelo app via RPC;
--   2. `profiles.push_enabled`, o liga/desliga do perfil;
--   3. `notifications.pushed_at`, o que já entrou num resumo;
--   4. `push_log`, um registro por envio (só service_role);
--   5. `push_digest_candidates()`, quem recebe o resumo agora e o quê;
--   6. o agendamento de hora em hora da função `push-digest` (pg_cron +
--      pg_net).
--
-- O agendamento nasce DESLIGADO: `invoke_push_digest()` não chama nada
-- enquanto não existir o segredo `push_digest_secret` no Vault. Ligar e
-- desligar está no fim do arquivo.

-- ────────────── Tokens ──────────────
create table if not exists public.push_tokens (
  token        text primary key check (char_length(token) between 1 and 255),
  user_id      uuid not null references public.profiles(id) on delete cascade,
  platform     text not null check (platform in ('ios', 'android')),
  -- idioma do app (pt, en, es), para o texto do push
  locale       text check (char_length(locale) <= 20),
  -- IANA, ex. America/Sao_Paulo. Fuso inválido não recebe resumo.
  time_zone    text check (char_length(time_zone) <= 64),
  app_version  text check (char_length(app_version) <= 32),
  created_at   timestamptz not null default now(),
  last_seen_at timestamptz not null default now()
);

create index if not exists idx_push_tokens_user
  on public.push_tokens (user_id, last_seen_at desc);

alter table public.push_tokens enable row level security;

-- O app lê e apaga os próprios tokens. Gravar é só pela RPC abaixo: o token é
-- do aparelho, e quando outra pessoa entra no mesmo aparelho ele precisa
-- mudar de dono, o que uma policy de update (só o próprio) não permite.
drop policy if exists push_tokens_select_own on public.push_tokens;
create policy push_tokens_select_own on public.push_tokens
  for select using (user_id = auth.uid());

drop policy if exists push_tokens_delete_own on public.push_tokens;
create policy push_tokens_delete_own on public.push_tokens
  for delete using (user_id = auth.uid());

revoke insert, update on table public.push_tokens from anon, authenticated;

-- Grava o token do aparelho para quem está logado, ou só atualiza
-- `last_seen_at` e os dados do aparelho. Chamada a cada abertura.
create or replace function public.register_push_token(
  p_token       text,
  p_platform    text,
  p_locale      text default null,
  p_time_zone   text default null,
  p_app_version text default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user uuid := auth.uid();
begin
  if v_user is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;

  insert into public.push_tokens as t
    (token, user_id, platform, locale, time_zone, app_version)
  values
    (p_token, v_user, p_platform, p_locale, p_time_zone, p_app_version)
  on conflict (token) do update
    set user_id      = excluded.user_id,
        platform     = excluded.platform,
        locale       = excluded.locale,
        time_zone    = excluded.time_zone,
        app_version  = excluded.app_version,
        last_seen_at = now(),
        -- token que muda de dono conta como novo
        created_at   = case when t.user_id = excluded.user_id
                            then t.created_at else now() end;

  -- No máximo 10 aparelhos por pessoa: os mais antigos saem.
  delete from public.push_tokens
   where user_id = v_user
     and token in (
       select token from public.push_tokens
        where user_id = v_user
        order by last_seen_at desc
        offset 10
     );
end;
$$;

revoke all on function public.register_push_token(text, text, text, text, text) from public;
grant execute on function public.register_push_token(text, text, text, text, text) to authenticated;

-- ────────────── Liga/desliga do perfil ──────────────
alter table public.profiles
  add column if not exists push_enabled boolean not null default true;

-- ────────────── O que já foi para um resumo ──────────────
alter table public.notifications
  add column if not exists pushed_at timestamptz;

create index if not exists idx_notifications_push_pending
  on public.notifications (recipient_id, created_at desc)
  where pushed_at is null and is_read = false;

-- ────────────── Registro de envios ──────────────
-- Uma linha por aparelho em cada resumo. O recibo da Expo chega depois e é
-- conferido na rodada seguinte.
create table if not exists public.push_log (
  id                 bigint generated always as identity primary key,
  user_id            uuid references public.profiles(id) on delete cascade,
  -- para apagar o token se o recibo vier com DeviceNotRegistered
  token              text,
  platform           text,
  -- tipos que entraram no resumo, ex. {comment,follow}
  kinds              text[] not null default '{}',
  item_count         integer not null default 0,
  -- ticket da Expo: ok (aceito) ou error (recusado na hora)
  status             text not null check (status in ('ok', 'error')),
  error              text,
  ticket_id          text,
  -- recibo: ok, error, ou nulo enquanto não conferido
  receipt_status     text check (receipt_status in ('ok', 'error')),
  receipt_error      text,
  receipt_checked_at timestamptz,
  created_at         timestamptz not null default now()
);

create index if not exists idx_push_log_user_time
  on public.push_log (user_id, created_at desc);

create index if not exists idx_push_log_receipt_pending
  on public.push_log (created_at)
  where ticket_id is not null and receipt_checked_at is null;

alter table public.push_log enable row level security;
-- Sem policies: só service_role.
revoke all on table public.push_log from anon, authenticated;

-- ────────────── Quem recebe o resumo agora ──────────────
-- Uma linha por pessoa com algo pendente, cujo aparelho mais recente está na
-- hora `p_hour` do próprio fuso. Com `p_user_id`, devolve só essa pessoa e
-- ignora a hora e o limite de 1 por dia (teste de envio).
--
-- Entra no resumo: follow, curtida e comentário não lidos, ainda não
-- enviados, dos últimos 7 dias, de quem a pessoa não bloqueou nem foi
-- bloqueada por. Denúncias (admins) ficam de fora.
create or replace function public.push_digest_candidates(
  p_hour    integer default 19,
  p_user_id uuid default null,
  p_limit   integer default 500
)
returns table (
  user_id uuid,
  locale  text,
  tokens  jsonb,
  items   jsonb
)
language sql
stable
security definer
set search_path = public
as $$
  with latest as (
    -- aparelho usado por último, com fuso válido
    select distinct on (t.user_id) t.user_id, t.locale, t.time_zone
      from public.push_tokens t
      join pg_timezone_names z on z.name = t.time_zone
     where p_user_id is null or t.user_id = p_user_id
     order by t.user_id, t.last_seen_at desc
  ),
  due as (
    select l.*
      from latest l
      join public.profiles p on p.id = l.user_id and p.push_enabled
     where (
             p_user_id is not null
             or extract(hour from now() at time zone l.time_zone) = p_hour
           )
       -- nunca mais de 1 resumo por dia
       and (
             p_user_id is not null
             or not exists (
               select 1 from public.push_log g
                where g.user_id = l.user_id
                  and g.status = 'ok'
                  and g.created_at > now() - interval '20 hours'
             )
           )
  )
  select d.user_id,
         d.locale,
         (select jsonb_agg(jsonb_build_object('token', t.token, 'platform', t.platform))
            from public.push_tokens t
           where t.user_id = d.user_id) as tokens,
         x.items
    from due d
    cross join lateral (
      select jsonb_agg(
               jsonb_build_object(
                 'id', n.id,
                 'type', n.type,
                 'actor', coalesce(nullif(a.display_name, ''), a.username),
                 'review_id', n.review_id,
                 'game', g.title
               )
               order by n.created_at desc
             ) as items
        from public.notifications n
        join public.profiles a on a.id = n.actor_id
        left join public.reviews r on r.id = n.review_id
        left join public.games g on g.id = r.game_id
       where n.recipient_id = d.user_id
         and n.type in ('follow', 'like', 'comment')
         and not n.is_read
         and n.pushed_at is null
         and n.created_at > now() - interval '7 days'
         and not exists (
           select 1 from public.user_blocks b
            where (b.blocker_id = d.user_id and b.blocked_id = n.actor_id)
               or (b.blocker_id = n.actor_id and b.blocked_id = d.user_id)
         )
    ) x
   where x.items is not null
   limit p_limit;
$$;

revoke all on function public.push_digest_candidates(integer, uuid, integer) from public, anon, authenticated;
grant execute on function public.push_digest_candidates(integer, uuid, integer) to service_role;

-- ────────────── Agendamento ──────────────
create extension if not exists pg_net with schema extensions;
create extension if not exists pg_cron with schema pg_catalog;

-- Chama a Edge Function `push-digest`. Sem o segredo no Vault, não faz nada:
-- é o desligado.
create or replace function public.invoke_push_digest()
returns bigint
language plpgsql
security definer
set search_path = public
as $$
declare
  v_secret text;
  v_request bigint;
begin
  select decrypted_secret into v_secret
    from vault.decrypted_secrets
   where name = 'push_digest_secret'
   limit 1;

  if v_secret is null then
    return null;
  end if;

  select net.http_post(
    url     := 'https://faryowbibtszfnwawecs.supabase.co/functions/v1/push-digest',
    headers := jsonb_build_object(
                 'Content-Type', 'application/json',
                 'x-push-digest-secret', v_secret
               ),
    body    := '{}'::jsonb,
    timeout_milliseconds := 10000
  ) into v_request;

  return v_request;
end;
$$;

revoke all on function public.invoke_push_digest() from public, anon, authenticated;

-- No minuto 0 de cada hora. Fusos de meia hora (Índia, Terra Nova) caem às
-- 19:30, dentro da janela das 19h.
select cron.schedule('push-digest', '0 * * * *', 'select public.invoke_push_digest()');

-- ────────────── Ligar e desligar (fora da migration) ──────────────
-- Ligar: o mesmo valor no Vault e nas secrets da função.
--   select vault.create_secret('<valor>', 'push_digest_secret');
--   npx supabase secrets set PUSH_DIGEST_SECRET=<valor> --project-ref faryowbibtszfnwawecs
-- Desligar:
--   delete from vault.secrets where name = 'push_digest_secret';

notify pgrst, 'reload schema';
