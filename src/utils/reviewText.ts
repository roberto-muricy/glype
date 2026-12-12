/** Texto mínimo para uma review aparecer para quem não conhece o autor. */
const MIN_WORDS = 3;
const MIN_CHARS = 20;

/**
 * Se o texto da review serve para mostrar a desconhecidos: no feed da
 * comunidade da Home e no bloco "Comunidade Glype" da página do jogo.
 *
 * Tira rabiscos de teste ("Djdidg", "Ishskbeoeb") e respostas de uma palavra
 * ("Sim"), que eram boa parte das reviews com texto. Exige 3 palavras com
 * pelo menos duas letras e 20 caracteres. A regex é de letras latinas, sem
 * `\p{L}`, para não depender do suporte do Hermes a classes Unicode.
 */
export function isSubstantialReviewText(body: string | null | undefined): boolean {
  const text = body?.trim() ?? '';
  if (text.length < MIN_CHARS) return false;
  return text.split(/\s+/).filter((w) => /[A-Za-zÀ-ÿ]{2,}/.test(w)).length >= MIN_WORDS;
}
