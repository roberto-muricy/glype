// Classificação de erros de login social.
//
// Cancelar (fechar a janela da Apple ou o seletor do Google) não é falha: não
// deve mostrar erro na tela, virar alerta no Sentry nem contar como
// `signin_failed` no PostHog.
//
// Classifica por `code`, como o expo-apple-authentication já faz — evita
// `instanceof` em subclasse de Error, que é frágil com o transform de classes
// do Babel. Sem imports de propósito: dá pra testar com Node puro.

/** Código do expo-apple-authentication quando o usuário fecha a janela da Apple. */
const APPLE_CANCELED_CODE = 'ERR_REQUEST_CANCELED';

/** Código nosso para o cancelamento do Google (o SDK v16 não rejeita nesse caso). */
const GOOGLE_CANCELED_CODE = 'GOOGLE_SIGN_IN_CANCELED';

const CANCELED_CODES = new Set([APPLE_CANCELED_CODE, GOOGLE_CANCELED_CODE]);

/** Erro lançado pelo serviço quando `GoogleSignin.signIn()` volta `{ type: 'cancelled' }`. */
export function googleSignInCanceledError(): Error & { code: string } {
  return Object.assign(new Error('Login com Google cancelado pelo usuário.'), {
    code: GOOGLE_CANCELED_CODE,
  });
}

function errorField(e: unknown, field: 'code' | 'message' | 'name' | 'status'): string {
  if (typeof e !== 'object' || e === null || !(field in e)) return '';
  const value = (e as Record<string, unknown>)[field];
  // AuthError tem `code` mesmo quando indefinido; não pode virar "undefined".
  return value == null ? '' : String(value);
}

/**
 * Credenciais recusadas no login por email.
 *
 * O Supabase devolve o mesmo erro em dois casos bem diferentes: senha errada,
 * e conta que existe mas foi criada com Apple ou Google — e portanto não tem
 * senha nenhuma. Nos dados de produção, 7 pessoas bateram nisso 19 vezes sem
 * nunca conseguir entrar, uma delas tentando 8 vezes seguidas. Por isso a
 * mensagem na tela cita os botões sociais em vez de só dizer "senha incorreta".
 */
export function isInvalidCredentials(e: unknown): boolean {
  return (
    errorField(e, 'code') === 'invalid_credentials' ||
    /invalid login credentials/i.test(errorField(e, 'message'))
  );
}

/**
 * Email como o servidor espera: sem espaço nenhum. O teclado e o colar
 * costumam deixar espaços no meio ("nome @gmail.com"), e o Supabase recusa o
 * endereço inteiro com `validation_failed`. Em 02/12/2026 alguém tentou
 * redefinir a senha 4 vezes assim e desistiu.
 */
export function normalizeEmail(email: string): string {
  return email.replace(/\s+/g, '');
}

/** Checagem mínima antes de chamar o servidor: um @ com algo dos dois lados. */
export function looksLikeEmail(email: string): boolean {
  return /^[^@]+@[^@]+$/.test(normalizeEmail(email));
}

/** O servidor recusou o formato do email. */
export function isInvalidEmail(e: unknown): boolean {
  return /invalid format|validate email/i.test(errorField(e, 'message'));
}

/** Email já cadastrado — o outro lado do mesmo beco sem saída. */
export function isUserAlreadyRegistered(e: unknown): boolean {
  return (
    errorField(e, 'code') === 'user_already_exists' ||
    /already registered|already been registered/i.test(errorField(e, 'message'))
  );
}

/** Código nosso: o nome de usuário do cadastro já é de outra pessoa. */
const USERNAME_TAKEN_CODE = 'username_taken';

export function usernameTakenError(): Error & { code: string } {
  return Object.assign(new Error('Nome de usuário já existe.'), { code: USERNAME_TAKEN_CODE });
}

export function isUsernameTaken(e: unknown): boolean {
  return errorField(e, 'code') === USERNAME_TAKEN_CODE;
}

/**
 * O banco recusou a conta nova. O trigger que cria o perfil falha quando o
 * nome de usuário é repetido, e o Supabase só devolve este erro genérico.
 */
export function isSaveUserFailure(e: unknown): boolean {
  return (
    errorField(e, 'code') === 'unexpected_failure' ||
    /database error saving new user/i.test(errorField(e, 'message'))
  );
}

/** Conta criada mas email ainda não confirmado. */
export function isEmailNotConfirmed(e: unknown): boolean {
  return (
    errorField(e, 'code') === 'email_not_confirmed' ||
    /email not confirmed/i.test(errorField(e, 'message'))
  );
}

/** `CommonStatusCodes.NETWORK_ERROR` do Google Play Services (GLYPE-S). */
const GOOGLE_ANDROID_NETWORK_CODE = '7';

// Sem internet, tempo esgotado, servidor não encontrado ou conexão perdida. Os
// outros códigos do domínio (certificado, por exemplo) não são falta de internet.
const IOS_NETWORK_ERROR = /NSURLErrorDomain Code=-(1001|1003|1004|1005|1009)\b/;

/**
 * A pessoa ficou sem internet no meio do login. Não é defeito do app: a tela
 * diz o que houve e não vira alerta no Sentry. A Apple fica de fora quando a
 * falha é na janela dela: o erro que devolve não diz a causa.
 */
export function isNetworkError(e: unknown): boolean {
  const message = errorField(e, 'message');
  // O supabase-js usa o mesmo nome para 502, 503 e 504, que são falha do servidor.
  if (Number(errorField(e, 'status')) >= 400) return false;
  return (
    errorField(e, 'code') === GOOGLE_ANDROID_NETWORK_CODE ||
    errorField(e, 'name') === 'AuthRetryableFetchError' ||
    IOS_NETWORK_ERROR.test(message) ||
    /network request failed|fetch failed|failed to fetch/i.test(message)
  );
}

/**
 * Motivo curto da falha, para o analytics. Só códigos: a mensagem nunca vai,
 * porque pode trazer o email que a pessoa digitou.
 */
export function authErrorReason(e: unknown): string {
  const code = errorField(e, 'code');
  if (/^[a-z][a-z0-9_]{1,60}$/.test(code)) return code;
  if (isInvalidCredentials(e)) return 'invalid_credentials';
  if (isEmailNotConfirmed(e)) return 'email_not_confirmed';

  const status = Number(errorField(e, 'status'));
  if (status >= 400) return `http_${status}`;
  return isNetworkError(e) ? 'network' : 'unknown';
}

/** Código de redefinição errado, vencido ou já usado. */
export function isInvalidResetCode(e: unknown): boolean {
  return ['otp_expired', 'otp_disabled'].includes(errorField(e, 'code'));
}

/** Senha recusada pela política do Supabase. */
export function isWeakPassword(e: unknown): boolean {
  return errorField(e, 'code') === 'weak_password';
}

/** A senha nova é igual à atual. */
export function isSamePassword(e: unknown): boolean {
  return errorField(e, 'code') === 'same_password';
}

/** Pediu email demais em pouco tempo. */
export function isEmailRateLimited(e: unknown): boolean {
  return (
    ['over_email_send_rate_limit', 'over_request_rate_limit'].includes(errorField(e, 'code')) ||
    errorField(e, 'status') === '429'
  );
}

export function isSignInCanceled(e: unknown): boolean {
  return (
    typeof e === 'object' &&
    e !== null &&
    'code' in e &&
    CANCELED_CODES.has(String((e as { code: unknown }).code))
  );
}
