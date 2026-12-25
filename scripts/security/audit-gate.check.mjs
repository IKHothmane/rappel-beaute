import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { evaluateAudit } from "./audit-gate.mjs";

const date = "2026-12-25";
const id = "GHSA-test-test-test";
const advisory = { name: "fixture", severity: "high", title: "Synthetic advisory", url: `https://github.com/advisories/${id}` };
const exception = { id, package: "fixture", severity: "high", reason: "Fixture only", expires: "2026-12-31" };
function report(vulnerabilities = {}) {
  const counts = { info: 0, low: 0, moderate: 0, high: 0, critical: 0, total: 0 };
  for (const v of Object.values(vulnerabilities)) {
    counts[v.severity]++;
    counts.total++;
  }
  return { auditReportVersion: 2, vulnerabilities, metadata: { vulnerabilities: counts } };
}
const vulnerable = report({ fixture: { severity: "high", via: [advisory] } });

test("audit v2 vide mais valide accepté", () => assert.deepEqual(evaluateAudit(report(), [], date), { count: 0, failures: [], stale: [] }));
test("erreur registre refusée", () => assert.throws(() => evaluateAudit({ error: { code: "EAI_AGAIN" } }, [], date), /incomplet/));
test("rapport vide refusé", () => assert.throws(() => evaluateAudit({}, [], date), /incomplet/));
test("totaux incohérents refusés", () => {
  const data = report();
  data.metadata.vulnerabilities.total = 1;
  assert.throws(() => evaluateAudit(data, [], date), /totaux/);
});
test("référence transitive manquante refusée", () => assert.throws(() => evaluateAudit(report({ a: { severity: "high", via: ["missing"] } }), [], date), /absente/));
test("avis élevé sans exception bloque", () => assert.equal(evaluateAudit(vulnerable, [], date).failures.length, 1));
test("exception documentée et valide acceptée", () => assert.equal(evaluateAudit(vulnerable, [exception], date).failures.length, 0));
test("exception expirée bloque", () => assert.equal(evaluateAudit(vulnerable, [{ ...exception, expires: "2026-12-24" }], date).failures.length, 1));
test("date invalide bloque", () => assert.equal(evaluateAudit(vulnerable, [{ ...exception, expires: "2026-02-31" }], date).failures.length, 1));
test("changement de sévérité ou de paquet bloque", () => {
  assert.equal(evaluateAudit(vulnerable, [{ ...exception, severity: "moderate" }], date).failures.length, 1);
  assert.equal(evaluateAudit(vulnerable, [{ ...exception, package: "other" }], date).failures.length, 1);
});
test("exception dupliquée refusée", () => assert.throws(() => evaluateAudit(vulnerable, [exception, exception], date), /dupliqué/));
test("le processus CLI retourne un code non nul en cas de panne npm", () => {
  const script = fileURLToPath(new URL("./audit-gate.mjs", import.meta.url));
  const result = spawnSync(process.execPath, [script], { input: '{"error":{"code":"EAI_AGAIN"}}', encoding: "utf8" });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Échec du contrôle/);
});
