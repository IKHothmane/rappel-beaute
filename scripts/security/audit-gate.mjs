#!/usr/bin/env node
/**
 * Contrôle bloquant des dépendances de production.
 * Lit `npm audit --omit=dev --json` (stdin ou fichier) et échoue si un avis de gravité
 * élevée ou critique n'est pas couvert par une exception documentée et non expirée
 * dans .github/security-audit-exceptions.json.
 *
 *   npm audit --omit=dev --json | node scripts/security/audit-gate.mjs
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const exceptionsPath = path.join(root, ".github/security-audit-exceptions.json");
const blocking = new Set(["high", "critical"]);

const input = process.argv[2] ? fs.readFileSync(process.argv[2], "utf8") : fs.readFileSync(0, "utf8");
const audit = JSON.parse(input);
const exceptions = JSON.parse(fs.readFileSync(exceptionsPath, "utf8")).exceptions ?? [];
const today = new Date().toISOString().slice(0, 10);
const byId = new Map(exceptions.map((entry) => [entry.id, entry]));

const advisories = new Map();
for (const vulnerability of Object.values(audit.vulnerabilities ?? {})) {
  for (const via of vulnerability.via ?? []) {
    if (typeof via === "object" && via.url && blocking.has(via.severity)) {
      advisories.set(via.url.split("/").pop(), { package: via.name, severity: via.severity, title: via.title });
    }
  }
}

const failures = [];
for (const [id, advisory] of advisories) {
  const exception = byId.get(id);
  if (!exception) failures.push(`${id} (${advisory.severity}) ${advisory.package}: ${advisory.title} : aucune exception`);
  else if (!exception.reason || !exception.expires) failures.push(`${id} : exception sans justification ou sans date`);
  else if (exception.expires < today) failures.push(`${id} : exception expirée le ${exception.expires}`);
}
const stale = exceptions.filter((entry) => !advisories.has(entry.id)).map((entry) => entry.id);

console.log(`Avis élevés ou critiques : ${advisories.size}, exceptions actives : ${advisories.size - failures.length}`);
if (stale.length) console.log(`Exceptions devenues inutiles (à retirer) : ${stale.join(", ")}`);
if (failures.length) {
  console.error("Dépendances de production bloquantes :\n- " + failures.join("\n- "));
  process.exit(1);
}
