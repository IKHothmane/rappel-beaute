/** Bornes et lecture des montants (MAD) reçus des API : finis, arrondis à 2 décimales, plafonnés. */

/** Plafond technique d'un montant unitaire (pas une règle métier par rôle). */
export const MONEY_MAX = 10_000_000;
export const ID_MAX_LENGTH = 100;
export const KEY_MAX_LENGTH = 128;
export const TEXT_MAX_LENGTH = 500;

export function toFiniteNumber(v: unknown): number | undefined {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v))) return Number(v);
  return undefined;
}

export function roundMoney(n: number): number {
  return Math.round(n * 100) / 100;
}

/**
 * Montant valide : nombre fini, arrondi à 2 décimales, entre `min` et `MONEY_MAX`.
 * `exclusiveMin` refuse la valeur `min` elle-même (montant strictement positif).
 */
export function readMoney(
  v: unknown,
  opts: { min?: number; max?: number; exclusiveMin?: boolean } = {},
): number | undefined {
  const n = toFiniteNumber(v);
  if (n === undefined) return undefined;
  const rounded = roundMoney(n);
  const min = opts.min ?? 0;
  const max = opts.max ?? MONEY_MAX;
  if (opts.exclusiveMin ? rounded <= min : rounded < min) return undefined;
  if (rounded > max) return undefined;
  return rounded;
}

export function isAbsent(v: unknown): boolean {
  return v === undefined || v === null || v === "";
}

/** Texte rogné ; undefined si vide. Les textes libres sont tronqués, jamais refusés. */
export function readText(v: unknown, max = TEXT_MAX_LENGTH): string | undefined {
  if (typeof v !== "string") return undefined;
  const t = v.trim();
  return t.length ? t.slice(0, max) : undefined;
}

/** Identifiant ou clé : refusé (undefined + invalid) quand trop long. */
export function readId(v: unknown, max = ID_MAX_LENGTH): { value?: string; invalid: boolean } {
  if (isAbsent(v)) return { invalid: false };
  if (typeof v !== "string") return { invalid: true };
  const t = v.trim();
  if (!t) return { invalid: false };
  if (t.length > max) return { invalid: true };
  return { value: t, invalid: false };
}

/** Date ISO valide ou undefined. */
export function readDate(v: unknown): Date | undefined {
  if (typeof v !== "string" || !v.trim()) return undefined;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? undefined : d;
}
