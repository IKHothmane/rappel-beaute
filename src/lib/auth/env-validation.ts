/**
 * Validation centralisée des secrets et variables obligatoires en production.
 * Module pur (aucune dépendance Node) : appelé au démarrage par instrumentation.ts et testable seul.
 * Ne renvoie jamais la valeur d'un secret, seulement le nom de la variable et la raison.
 */

export type EnvIssue = { level: "error" | "warn"; variable: string; reason: string };

const DEMO_MARKERS = ["change-me", "changeme", "change_me", "dev-only", "insecure", "replace-me", "your-secret", "example", "demo", "placeholder"];

/** Secret trop court, répétitif, à faible variété de caractères ou reprenant une valeur de démonstration. */
export function weakSecretReason(value: string, minLength: number): string | null {
  if (value.length < minLength) return `moins de ${minLength} caractères`;
  const lower = value.toLowerCase();
  if (DEMO_MARKERS.some((marker) => lower.includes(marker))) return "valeur de démonstration";
  if (/^(.)\1+$/.test(value)) return "un seul caractère répété";
  if (new Set(value).size < 10) return "trop peu de caractères distincts";
  return null;
}

type SecretRule = { variable: string; minLength: number; required: boolean };

const SECRET_RULES: SecretRule[] = [
  { variable: "SESSION_SECRET", minLength: 32, required: true },
  { variable: "ENCRYPTION_KEY", minLength: 16, required: true },
  { variable: "RLS_CONTEXT_KEY", minLength: 32, required: false },
  { variable: "CRON_SECRET", minLength: 24, required: false },
  { variable: "ORIGIN_SECRET", minLength: 24, required: false },
  { variable: "TELEGRAM_WEBHOOK_SECRET", minLength: 16, required: false },
  { variable: "WHATSAPP_APP_SECRET", minLength: 16, required: false },
  { variable: "WHATSAPP_VERIFY_TOKEN", minLength: 16, required: false },
  { variable: "HEALTH_TOKEN", minLength: 16, required: false },
];

export function validateProductionEnv(env: NodeJS.ProcessEnv = process.env): EnvIssue[] {
  if (env.NODE_ENV !== "production") return [];
  const issues: EnvIssue[] = [];

  for (const rule of SECRET_RULES) {
    const value = env[rule.variable]?.trim();
    if (!value) {
      if (rule.required) issues.push({ level: "error", variable: rule.variable, reason: "absent" });
      continue;
    }
    const weak = weakSecretReason(value, rule.minLength);
    if (weak) issues.push({ level: rule.required ? "error" : "warn", variable: rule.variable, reason: weak });
  }

  // Une même valeur pour deux usages supprime la séparation des clés.
  const seen = new Map<string, string>();
  for (const rule of SECRET_RULES) {
    const value = env[rule.variable]?.trim();
    if (!value) continue;
    const other = seen.get(value);
    if (other) issues.push({ level: "error", variable: rule.variable, reason: `identique à ${other}` });
    else seen.set(value, rule.variable);
  }

  if (!env.ORIGIN_SECRET?.trim()) {
    issues.push({ level: "warn", variable: "ORIGIN_SECRET", reason: "absent : les en-têtes d'IP client et l'origine Cloudflare ne sont pas authentifiés" });
  }
  if (!env.DATABASE_URL?.trim()) issues.push({ level: "error", variable: "DATABASE_URL", reason: "absent" });
  if (env.COOKIE_SECURE === "false") {
    issues.push({ level: "warn", variable: "COOKIE_SECURE", reason: "false : ignoré en production publique, à retirer" });
  }
  return issues;
}

/** Lève une erreur au démarrage si une variable obligatoire est absente ou faible ; consigne les avertissements. */
export function assertProductionEnv(log: (message: string) => void = () => undefined, env: NodeJS.ProcessEnv = process.env): void {
  const issues = validateProductionEnv(env);
  for (const issue of issues.filter((item) => item.level === "warn")) log(`[env] ${issue.variable} : ${issue.reason}`);
  const errors = issues.filter((item) => item.level === "error");
  if (errors.length > 0) {
    throw new Error(`Configuration de production invalide : ${errors.map((item) => `${item.variable} (${item.reason})`).join(", ")}`);
  }
}
