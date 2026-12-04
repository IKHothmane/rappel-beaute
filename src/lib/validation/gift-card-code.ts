/**
 * Un code de carte cadeau est une valeur au porteur : hors OWNER/MANAGER, seuls ses 4 derniers caractères
 * sont renvoyés par l'API (le reste est remplacé par des astérisques).
 */
export function maskGiftCardCode(code: string): string {
  if (code.length <= 4) return "****";
  return `${"*".repeat(Math.min(code.length - 4, 12))}${code.slice(-4)}`;
}

export function maskGiftCard<T extends { code: string }>(card: T, reveal: boolean): T {
  return reveal ? card : { ...card, code: maskGiftCardCode(card.code) };
}
