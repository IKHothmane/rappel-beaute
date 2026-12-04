/**
 * Recherche ILIKE/LIKE : `%`, `_` et `\` saisis par l'utilisateur sont des caractères ordinaires.
 * PostgreSQL utilise `\` comme échappement par défaut ; le motif reste passé en paramètre.
 */
export function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, "\\$&");
}

/** Motif « contient » prêt à être passé en paramètre d'un ILIKE. */
export function containsPattern(value: string): string {
  return `%${escapeLike(value)}%`;
}
