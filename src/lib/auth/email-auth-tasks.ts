import { runInScope } from "@/lib/db/tenant-context";
import { resendEmailSignup, startEmailSignup } from "@/lib/db/email-signup";
import { requestEmailChange } from "@/lib/db/account-security";
import { maskEmail, sendTransactionalEmail } from "@/lib/email/send";
import { alreadyHaveAccountEmail, emailChangeVerificationEmail, signupVerificationEmail } from "@/lib/email/auth-emails";
import { appLinkOrigin, canonicalAuthOrigin } from "@/lib/auth/auth-hosts";
import { logger } from "@/lib/logger";
import { SITE } from "@/lib/site";

/**
 * Traitements d'e-mails d'authentification exécutés APRÈS la réponse (même principe que password-reset-task) : la
 * route répond à l'identique et dans le même temps que l'adresse existe ou non ; la recherche, les écritures et
 * l'envoi ne se voient pas de l'extérieur. Toute erreur est journalisée sans adresse ; rien ne remonte.
 * Le jeton n'apparaît que dans le lien envoyé : il n'est jamais journalisé.
 */
const pending = new Set<Promise<void>>();

function schedule(reason: string, label: string, work: () => Promise<void>): void {
  // Portée « public » explicite : la tâche survit au contexte de la requête.
  const task = runInScope({ kind: "public", reason }, async () => {
    try {
      await work();
    } catch (error) {
      logger.error(`${label} task failed`, { route: label, error: error instanceof Error ? error.name : "unknown" });
    }
  });
  pending.add(task);
  void task.finally(() => pending.delete(task));
}

const verifyLink = (origin: string, token: string, type?: "change") =>
  `${origin}/verify-email/?token=${encodeURIComponent(token)}${type ? `&type=${type}` : ""}`;

async function sendAlreadyHaveAccount(to: string, requestOrigin: string) {
  const mail = alreadyHaveAccountEmail({
    loginLink: `${canonicalAuthOrigin(requestOrigin)}/connexion/`,
    resetLink: `${appLinkOrigin(requestOrigin)}/forgot-password/`,
  });
  await sendTransactionalEmail({ to, ...mail });
}

/** Inscription : e-mail de vérification, ou « vous avez déjà un compte » (rien n'est créé), ou rien (PlatformUser). */
export function scheduleEmailSignup(input: { email: string; name: string; passwordHash: string; requestOrigin: string }): void {
  schedule("inscription e-mail", "/api/auth/signup/email", async () => {
    const result = await startEmailSignup({ email: input.email, name: input.name, passwordHash: input.passwordHash });
    if (result.kind === "created") {
      const mail = signupVerificationEmail({ name: input.name, link: verifyLink(canonicalAuthOrigin(input.requestOrigin), result.token) });
      await sendTransactionalEmail({ to: input.email, ...mail });
    } else if (result.kind === "existing") {
      await sendAlreadyHaveAccount(input.email, input.requestOrigin);
    }
  });
}

/** Renvoi du lien : mêmes branches que l'inscription ; sans inscription ouverte, aucun effet. */
export function scheduleEmailResend(input: { email: string; requestOrigin: string }): void {
  schedule("renvoi e-mail d'inscription", "/api/auth/signup/email/resend", async () => {
    const result = await resendEmailSignup(input.email);
    if (result.kind === "created") {
      const mail = signupVerificationEmail({ name: result.name, link: verifyLink(canonicalAuthOrigin(input.requestOrigin), result.token) });
      await sendTransactionalEmail({ to: input.email, ...mail });
    } else if (result.kind === "existing") {
      await sendAlreadyHaveAccount(input.email, input.requestOrigin);
    }
  });
}

/** Changement ou vérification d'adresse d'un compte connecté : le lien part vers la NOUVELLE adresse seulement. */
export function scheduleEmailChange(input: { userId: string; organizationId: string; email: string; requestOrigin: string }): void {
  schedule("changement d'e-mail", "/api/auth/account-security/email", async () => {
    const result = await requestEmailChange({ userId: input.userId, organizationId: input.organizationId, email: input.email });
    if (result.kind !== "created") return;
    const mail = emailChangeVerificationEmail({
      name: result.firstName,
      link: verifyLink(appLinkOrigin(input.requestOrigin), result.token, "change"),
      sameAddress: result.sameAddress,
    });
    await sendTransactionalEmail({ to: input.email, ...mail });
  });
}

/**
 * Alerte envoyée à l'ANCIENNE adresse quand l'adresse du compte vient d'être changée (les sessions ouvertes ont été
 * révoquées). Aucun lien : la nouvelle adresse n'est reprise que masquée.
 */
export function scheduleEmailChangedAlert(input: { previousEmail: string; newEmail: string }): void {
  schedule("alerte changement d'e-mail", "/api/auth/email/verify-change", async () => {
    const masked = maskEmail(input.newEmail);
    const text = [
      "Bonjour,",
      "",
      `L'adresse e-mail de votre compte ${SITE.name} vient d'être remplacée par ${masked}. Les sessions ouvertes ont été fermées.`,
      "",
      "Si vous êtes à l'origine de ce changement, vous n'avez rien à faire. Sinon, contactez-nous immédiatement et réinitialisez votre mot de passe.",
      "",
      `L'équipe ${SITE.name}`,
      "",
    ].join("\n");
    const escaped = masked.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] as string);
    const html = `<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.5;color:#1f2937;max-width:520px"><p>Bonjour,</p><p>L'adresse e-mail de votre compte ${SITE.name} vient d'être remplacée par <strong>${escaped}</strong>. Les sessions ouvertes ont été fermées.</p><p>Si vous êtes à l'origine de ce changement, vous n'avez rien à faire. Sinon, contactez-nous immédiatement et réinitialisez votre mot de passe.</p><p style="color:#6b7280">L'équipe ${SITE.name}</p></div>`;
    await sendTransactionalEmail({ to: input.previousEmail, subject: `Votre adresse e-mail a été modifiée - ${SITE.name}`, text, html });
  });
}

/** Attend les tâches en cours (tests). */
export async function flushAuthEmailTasks(): Promise<void> {
  await Promise.all([...pending]);
}
