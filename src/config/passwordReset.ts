/**
 * "Esqueci minha senha" na tela de login.
 *
 * Só ligar depois de configurar, no painel do Supabase:
 *   1. SMTP próprio (Authentication > Emails > SMTP Settings). O email embutido
 *      só entrega para membros da organização.
 *   2. O template "Reset password" com `{{ .Token }}`: o app pede o código, e o
 *      template padrão só manda link.
 */
export const PASSWORD_RESET_ENABLED = false;
