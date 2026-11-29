// Email já digitado no login, para a tela de "esqueci minha senha" não pedir de
// novo. Fica em memória de propósito: em parâmetro de rota ele poderia parar
// nos breadcrumbs do Sentry.

let email = '';

export function setDraftEmail(value: string): void {
  email = value.trim();
}

export function getDraftEmail(): string {
  return email;
}
