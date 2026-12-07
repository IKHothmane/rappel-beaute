import { NextRequest, NextResponse } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { parseProspectEmailRequest, personalize, renderProspectEmail } from "@/lib/prospects/email";

/** Envoi groupé d'e-mails aux prospects : validation, personnalisation et route (Resend et base simulés). */
const h = vi.hoisted(() => ({
  auth: { kind: "ok" as "ok" | "anonymous" | "other-role" },
  targets: vi.fn(),
  audit: vi.fn(),
  send: vi.fn(),
  configured: { value: true },
  rate: vi.fn(),
  suppressed: vi.fn(),
  contacted: vi.fn(),
}));

vi.mock("@/lib/auth/api-guard", () => ({
  requirePlatformSession: async () => {
    if (h.auth.kind === "anonymous") return { ok: false, response: NextResponse.json({ error: "Non authentifié." }, { status: 401 }) };
    return { ok: true, session: { id: "padm_test", firstName: "Test", lastName: "Admin", role: h.auth.kind === "ok" ? "SUPER_ADMIN" : "SUPPORT" } };
  },
}));
vi.mock("@/lib/http/route-scope", () => ({ platformRoute: <T,>(handler: T) => handler }));
vi.mock("@/lib/db/prospects", () => ({ listProspectEmailTargets: h.targets, recordProspectEmailBatch: h.audit, markProspectsContacted: h.contacted }));
vi.mock("@/lib/db/prospect-campaigns", () => ({ listSuppressedEmails: (...a: unknown[]) => h.suppressed(...a) }));
vi.mock("@/lib/email/send", () => ({
  EmailSendError: class EmailSendError extends Error {},
  isEmailConfigured: () => h.configured.value,
  sendTransactionalEmail: h.send,
}));
vi.mock("@/lib/rate-limit", () => ({ checkRateLimit: h.rate }));

import { POST } from "@/app/api/admin/prospects/send-email/route";

const A = "prsp_aaaaaaaa01";
const B = "prsp_bbbbbbbb02";
const C = "prsp_cccccccc03";

function post(body: unknown) {
  return new NextRequest("http://localhost/api/admin/prospects/send-email/", {
    method: "POST",
    headers: { "content-type": "application/json", "sec-fetch-site": "same-origin", origin: "http://localhost" },
    body: JSON.stringify(body),
  });
}
const valid = (ids: string[]) => ({ ids, subject: "Bonjour {nom}", message: "Hello {nom}\nSuite" });

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ shouldAdvanceTime: true });
  h.auth.kind = "ok";
  h.configured.value = true;
  h.rate.mockResolvedValue({ allowed: true });
  h.send.mockResolvedValue({ messageId: "m" });
  h.audit.mockResolvedValue(undefined);
  h.contacted.mockImplementation(async (_actor: unknown, ids: string[]) => ids);
  h.suppressed.mockResolvedValue(new Set<string>());
});

describe("validation et rendu", () => {
  it("refuse une sélection vide, trop grande ou invalide, et exige objet et message", () => {
    expect(parseProspectEmailRequest({ ids: [], subject: "a", message: "b" }).ok).toBe(false);
    expect(parseProspectEmailRequest({ ids: ["../x"], subject: "a", message: "b" }).ok).toBe(false);
    const many = Array.from({ length: 101 }, (_, i) => `prsp_${String(i).padStart(10, "0")}`);
    expect(parseProspectEmailRequest({ ids: many, subject: "a", message: "b" }).ok).toBe(false);
    expect(parseProspectEmailRequest({ ids: [A], subject: " ", message: "b" }).ok).toBe(false);
    expect(parseProspectEmailRequest({ ids: [A], subject: "a", message: "" }).ok).toBe(false);
    const ok = parseProspectEmailRequest({ ids: [A, A, B], subject: "Salut\nX", message: "Texte" });
    expect(ok).toMatchObject({ ok: true, value: { ids: [A, B], subject: "Salut X" } });
  });

  it("remplace {nom}, échappe le HTML et ajoute le message de désinscription", () => {
    expect(personalize("Bonjour { Nom }", "Salon Lina")).toBe("Bonjour Salon Lina");
    const mail = renderProspectEmail({ subject: "Pour {nom}", message: "Hello {nom}\n<b>x</b>", name: "<img src=x>\nSalon" });
    expect(mail.subject).not.toMatch(/[\r\n]/);
    expect(mail.html).not.toContain("<img src=x>");
    expect(mail.html).not.toContain("<b>x</b>");
    expect(mail.html).toContain("<br>");
    expect(mail.text).toContain("STOP");
  });
});

describe("POST /api/admin/prospects/send-email", () => {
  it("401 sans session, 403 hors super administrateur", async () => {
    h.auth.kind = "anonymous";
    expect((await POST(post(valid([A])))).status).toBe(401);
    h.auth.kind = "other-role";
    expect((await POST(post(valid([A])))).status).toBe(403);
    expect(h.send).not.toHaveBeenCalled();
  });

  it("503 quand le service e-mail n'est pas configuré, 429 au-delà de la limite", async () => {
    h.configured.value = false;
    expect((await POST(post(valid([A])))).status).toBe(503);
    h.configured.value = true;
    h.targets.mockResolvedValue([{ id: A, name: "Salon A", email: "a@exemple.ma" }]);
    h.rate.mockResolvedValue({ allowed: false, retryAfterSec: 30 });
    expect((await POST(post(valid([A])))).status).toBe(429);
    expect(h.send).not.toHaveBeenCalled();
  });

  it("un e-mail personnalisé par fiche ; ignore sans e-mail, invalide et doublon ; audit sans contenu", async () => {
    h.targets.mockResolvedValue([
      { id: A, name: "Salon A", email: "a@exemple.ma" },
      { id: B, name: "Salon B", email: null },
      { id: C, name: "Salon C", email: "A@exemple.ma" },
      { id: "prsp_dddddddd04", name: "Salon D", email: "pas-un-email" },
    ]);
    const res = await POST(post(valid([A, B, C, "prsp_dddddddd04", "prsp_eeeeeeee05"])));
    const json = await res.json();
    expect(res.status).toBe(200);
    expect(json).toMatchObject({ requested: 5, sent: 1, sentIds: [A], contactedIds: [A] });
    expect(h.contacted).toHaveBeenCalledWith(expect.objectContaining({ id: "padm_test" }), [A]);
    expect(json.skipped.map((s: { reason: string }) => s.reason).sort()).toEqual(["duplicate_email", "invalid_email", "no_email", "not_found"]);
    expect(h.send).toHaveBeenCalledTimes(1);
    expect(h.send.mock.calls[0][0]).toMatchObject({ to: "a@exemple.ma", subject: "Bonjour Salon A" });
    expect(h.send.mock.calls[0][0].text).toContain("Hello Salon A");
    expect(h.send.mock.calls[0][0].headers["List-Unsubscribe"]).toContain("prospect-unsubscribe");
    expect(h.send.mock.calls[0][0].html).toContain("Se désinscrire");
    expect(h.audit).toHaveBeenCalledWith(expect.objectContaining({ id: "padm_test" }), { requested: 5, sent: 1, failed: 0, skipped: 4 });
  });

  it("envoi direct (template « commercial ») : sans objet ni message, e-mail commercial complet", async () => {
    expect(parseProspectEmailRequest({ ids: [A], template: "commercial" })).toMatchObject({ ok: true, value: { template: "commercial" } });
    expect(parseProspectEmailRequest({ ids: [A], template: "autre" }).ok).toBe(false);
    h.targets.mockResolvedValue([{ id: A, name: "Salon A", email: "a@exemple.ma" }]);
    const res = await POST(post({ ids: [A], template: "commercial" }));
    expect(res.status).toBe(200);
    expect((await res.json()).sent).toBe(1);
    const mail = h.send.mock.calls[0][0];
    expect(mail.to).toBe("a@exemple.ma");
    expect(mail.html.replace(/[  ]/g, " ")).toContain("470 DH");
    expect(mail.html).toContain("15 jours d'essai gratuit");
    expect(mail.html).toContain("guide-rappel-beauty.pdf");
    expect(mail.html).toContain("prospect-unsubscribe");
    expect(mail.headers["List-Unsubscribe-Post"]).toBe("List-Unsubscribe=One-Click");
  });

  it("modèle « texte simple » : court, sans image ni bouton, signé e-mail et téléphone, avec désinscription", async () => {
    expect(parseProspectEmailRequest({ ids: [A], template: "simple" })).toMatchObject({ ok: true, value: { template: "simple" } });
    h.targets.mockResolvedValue([{ id: A, name: "Salon <A>", email: "a@exemple.ma" }]);
    const res = await POST(post({ ids: [A], template: "simple" }));
    expect((await res.json()).sent).toBe(1);
    const mail = h.send.mock.calls[0][0];
    expect(mail.subject).toBe("Rappel Beauty pour Salon <A> ?");
    expect(mail.html).not.toContain("<img");
    expect(mail.html).not.toContain("border-radius");
    expect(mail.html).not.toContain("Salon <A>");
    for (const part of ["rappelbeauty@gmail.com", "06 91 56 72 46", "15 jours", "STOP"]) expect(mail.text).toContain(part);
    expect(mail.text).toContain("prospect-unsubscribe");
    expect(mail.headers["List-Unsubscribe"]).toContain("prospect-unsubscribe");
  });

  it("un échec du changement de statut ne masque pas l'envoi", async () => {
    h.targets.mockResolvedValue([{ id: A, name: "Salon A", email: "a@exemple.ma" }]);
    h.contacted.mockRejectedValue(new Error("db"));
    const res = await POST(post({ ids: [A], template: "simple" }));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ sent: 1, contactedIds: [] });
  });

  it("503 explicite (et aucun envoi) quand la migration des campagnes n'est pas appliquée", async () => {
    h.targets.mockResolvedValue([{ id: A, name: "Salon A", email: "a@exemple.ma" }]);
    h.suppressed.mockRejectedValue(Object.assign(new Error("relation does not exist"), { code: "42P01" }));
    const res = await POST(post(valid([A])));
    expect(res.status).toBe(503);
    expect((await res.json()).error).toContain("migration");
    expect(h.send).not.toHaveBeenCalled();
  });

  it("signale les échecs sans casser le lot et s'arrête après trois échecs consécutifs", async () => {
    const ids = [A, B, C, "prsp_dddddddd04", "prsp_eeeeeeee05"];
    h.targets.mockResolvedValue(ids.map((id, i) => ({ id, name: `Salon ${i}`, email: `s${i}@exemple.ma` })));
    h.send.mockResolvedValueOnce({ messageId: "ok" }).mockRejectedValue(new Error("down"));
    const promise = POST(post(valid(ids)));
    await vi.runAllTimersAsync();
    const json = await (await promise).json();
    expect(json.sent).toBe(1);
    expect(json.failed).toHaveLength(3);
    expect(json.notAttempted).toBe(1);
    expect(json.stopped).toContain("interrompu");
    expect(h.send).toHaveBeenCalledTimes(4);
  });
});
