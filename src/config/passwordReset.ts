/**
 * "Esqueci minha senha" na tela de login.
 *
 * Depende de duas coisas no painel do Supabase (ver "Login por email" no
 * CLAUDE.md). Se uma delas sair do ar, desligar aqui e publicar um OTA:
 *   1. SMTP próprio (Authentication > Emails > SMTP Settings). O email embutido
 *      só entrega para membros da organização.
 *   2. O template "Reset password" com `{{ .Token }}`: o app pede o código, e o
 *      template padrão só manda link.
 */
export const PASSWORD_RESET_ENABLED = true;
