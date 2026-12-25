#!/usr/bin/env node
/**
 * Contrôle bloquant des dépendances de production.
 * Un rapport incomplet ou une erreur du registre ne constitue jamais un audit réussi.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const exceptionsPath = path.join(root, ".github/security-audit-exceptions.json");
const severities = ["info", "low", "moderate", "high", "critical"];
const blocking = new Set(["high", "critical"]);
const isRecord = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const nonEmpty = (value) => typeof value === "string" && value.trim().length > 0;

function readAdvisories(audit) {
  if (!isRecord(audit) || audit.error || audit.auditReportVersion !== 2 ||
      !isRecord(audit.vulnerabilities) || !isRecord(audit.metadata?.vulnerabilities)) {
    throw new Error("Rapport npm audit v2 absent, incomplet ou en erreur.");
  }
  const entries = Object.entries(audit.vulnerabilities);
  const counts = Object.fromEntries(severities.map((severity) => [severity, 0]));
  const advisories = new Map();
  for (const [name, vulnerability] of entries) {
    if (!isRecord(vulnerability) || !severities.includes(vulnerability.severity) ||
        !Array.isArray(vulnerability.via) || vulnerability.via.length === 0) {
      throw new Error(`Entrée d'audit incomplète : ${name}.`);
    }
    counts[vulnerability.severity] += 1;
    for (const via of vulnerability.via) {
      if (typeof via === "string") {
        if (!Object.hasOwn(audit.vulnerabilities, via)) {
          throw new Error(`Dépendance vulnérable référencée mais absente : ${via}.`);
        }
        continue;
      }
      if (!isRecord(via) || !severities.includes(via.severity) ||
          !nonEmpty(via.url) || !nonEmpty(via.name) || !nonEmpty(via.title)) {
        throw new Error(`Avis npm incomplet pour ${name}.`);
      }
      if (!blocking.has(via.severity)) continue;
      const id = new URL(via.url).pathname.split("/").filter(Boolean).pop();
      if (!id) throw new Error(`Identifiant d'avis absent pour ${name}.`);
      const advisory = { package: via.name, severity: via.severity, title: via.title };
      const previous = advisories.get(id);
      if (previous && (previous.package !== advisory.package || previous.severity !== advisory.severity)) {
        throw new Error(`Avis contradictoire : ${id}.`);
      }
      advisories.set(id, advisory);
    }
  }
  const reported = audit.metadata.vulnerabilities;
  if (reported.total !== entries.length ||
      severities.some((severity) => reported[severity] !== counts[severity])) {
    throw new Error("Les totaux npm audit ne correspondent pas aux entrées du rapport.");
  }
  if (counts.high + counts.critical > 0 && advisories.size === 0) {
    throw new Error("Des vulnérabilités bloquantes sont annoncées sans avis détaillé.");
  }
  return advisories;
}

export function evaluateAudit(audit, exceptions, today = new Date().toISOString().slice(0, 10)) {
  if (!Array.isArray(exceptions)) throw new Error("Liste d'exceptions invalide.");
  const byId = new Map();
  for (const entry of exceptions) {
    if (!isRecord(entry) || !nonEmpty(entry.id) || byId.has(entry.id)) {
      throw new Error("Exception sans identifiant ou identifiant dupliqué.");
    }
    byId.set(entry.id, entry);
  }

  const advisories = readAdvisories(audit);
  const failures = [];
  for (const [id, advisory] of advisories) {
    const exception = byId.get(id);
    if (!exception) {
      failures.push(`${id} (${advisory.severity}) ${advisory.package}: ${advisory.title} : aucune exception`);
    } else if (!nonEmpty(exception.reason) ||
               typeof exception.expires !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(exception.expires) ||
               !Number.isFinite(Date.parse(exception.expires)) ||
               new Date(exception.expires).toISOString().slice(0, 10) !== exception.expires) {
      failures.push(`${id} : exception sans justification ou sans date valide`);
    } else if (exception.package !== advisory.package || exception.severity !== advisory.severity) {
      failures.push(`${id} : le paquet ou la sévérité diffère de l'exception documentée`);
    } else if (exception.expires < today) {
      failures.push(`${id} : exception expirée le ${exception.expires}`);
    }
  }
  return {
    count: advisories.size,
    failures,
    stale: exceptions.filter((entry) => !advisories.has(entry.id)).map((entry) => entry.id),
  };
}

function main() {
  try {
    const input = process.argv[2] ? fs.readFileSync(process.argv[2], "utf8") : fs.readFileSync(0, "utf8");
    const audit = JSON.parse(input);
    const { exceptions } = JSON.parse(fs.readFileSync(exceptionsPath, "utf8"));
    const { count, failures, stale } = evaluateAudit(audit, exceptions);
    console.log(`Avis élevés ou critiques : ${count}, exceptions actives : ${count - failures.length}`);
    if (stale.length) console.log(`Exceptions devenues inutiles (à retirer) : ${stale.join(", ")}`);
    if (failures.length) {
      console.error("Dépendances de production bloquantes :\n- " + failures.join("\n- "));
      process.exitCode = 1;
    }
  } catch (error) {
    console.error(`Échec du contrôle de sécurité : ${error instanceof Error ? error.message : "rapport invalide"}`);
    process.exitCode = 1;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
