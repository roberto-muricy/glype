// Nome de usuário do cadastro. Sem imports de propósito: dá pra testar com
// Node puro.

export const MIN_USERNAME = 3;

/**
 * Transforma o que a pessoa digitou num nome de usuário válido (letras,
 * números e _), em vez de recusar: "João Silva" vira "Joao_Silva". A tela
 * mostra o resultado antes do envio, porque depois ele não pode ser trocado.
 *
 * O preenchimento automático do iOS às vezes põe o email inteiro neste campo.
 * O que vem depois do @ é descartado: o nome de usuário é público.
 */
export function cleanUsername(typed: string): string {
  return typed
    .replace(/^[\s@]+/, '')
    .replace(/@.*$/s, '')
    .trim()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[\s.-]+/g, '_')
    .replace(/[^a-z0-9_]/gi, '');
}
