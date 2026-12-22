/**
 * Budgeting needs a cheap, stable token estimate on-device; a real tokenizer is a model
 * concern and would drag the tokenizer runtime into every package (Part II §69).
 * ~4 characters per token matches BPE English closely enough for budget packing, and the
 * estimate is deliberately conservative (rounds up) so we never overflow the model window.
 */
export function estimateTokens(text: string): number {
  if (text.length === 0) return 0;
  const words = text.trim().split(/\s+/).length;
  const chars = Math.ceil(text.length / 4);
  return Math.max(1, Math.max(words, chars));
}

/** Truncate to a token budget on a word boundary, preserving meaning at the head. */
export function truncateToTokens(text: string, maxTokens: number): string {
  if (estimateTokens(text) <= maxTokens) return text;
  const maxChars = Math.max(8, maxTokens * 4);
  const cut = text.slice(0, maxChars);
  const lastSpace = cut.lastIndexOf(" ");
  return `${(lastSpace > maxChars * 0.6 ? cut.slice(0, lastSpace) : cut).trimEnd()}…`;
}
