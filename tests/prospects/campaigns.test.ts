import { createHmac } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { signUnsubscribeToken, unsubscribeUrlFor, verifyUnsubscribeToken } from "@/lib/prospects/campaigns/token";
import { parseResendEvent, verifySvixSignature } from "@/lib/prospects/campaigns/webhook";
import { parseCampaignInput, parseScheduledFor } from "@/lib/prospects/campaigns/validation";

const h = vi.hoisted(() => ({
  auth: { kind: "ok" as "ok" | "anonymous" | "other-role" },
  suppress: vi.fn(),
  apply: vi.fn(),
  list: vi.fn(),
  rate: vi.fn(),
}));

vi.mock("@/lib/auth/api-guard", () => ({
  requirePlatformSession: async () => {
    if (h.auth.kind === "anonymous") return { ok: false, response: NextResponse.json({ error: "Non authentifié." }, { status: 401 }) };
    return { ok: true, session: { id: "padm_test", firstName: "Test", lastName: "Admin", role: h.auth.kind === "ok" ? "SUPER_ADMIN" : "SUPPORT" } };
  },
}));
vi.mock("@/lib/http/route-scope", () => ({ platformRoute: <T,>(f: T) => f, publicRoute: <T,>(f: T) => f, jobRoute: <T,>(f: T) => f }));
vi.mock("@/lib/db/prospect-campaigns", () => {
  class CampaignNotFoundError extends Error {}
  class CampaignStateError extends Error {}
  return {
    CampaignNotFoundError,
    CampaignStateError,
    suppressEmail: h.suppress,
    applyProviderEvent: h.apply,
    listCampaigns: h.list,
    createCampaign: vi.fn(),
    resolveAudience: vi.fn(),
    listDueCampaignIds: vi.fn(),
  };
});
vi.mock("@/lib/rate-limit", () => ({ checkRateLimit: h.rate }));

import { GET as unsubGet, POST as unsubPost } from "@/app/api/public/prospect-unsubscribe/route";
import { POST as webhookPost } from "@/app/api/public/resend-webhook/route";
import { GET as listGet, POST as createPost } from "@/app/api/admin/prospects/campaigns/route";
import { POST as cronPost } from "@/app/api/cron/prospect-campaigns/route";

const SECRET = `whsec_${Buffer.from("secret-de-test-0123456789").toString("base64")}`;
function svix(body: string, over: { id?: string; ts?: number; secret?: string } = {}) {
  const id = over.id ?? "msg_1";
  const ts = String(over.ts ?? Math.floor(Date.now() / 1000));
  const key = Buffer.from((over.secret ?? SECRET).slice(6), "base64");
  const sig = createHmac("sha256", key).update(`${id}.${ts}.${body}`).digest("base64");
  return { "svix-id": id, "svix-timestamp": ts, "svix-signature": `v1,${sig}` };
}

beforeEach(() => {
  vi.clearAllMocks();
  h.auth.kind = "ok";
  h.rate.mockResolvedValue({ allowed: true });
  h.suppress.mockResolvedValue(undefined);
  h.apply.mockResolvedValue(true);
  h.list.mockResolvedValue([]);
  delete process.env.RESEND_WEBHOOK_SECRET;
  delete process.env.CRON_SECRET;
});

describe("jeton de désinscription", () => {
  it("accepte son propre jeton et refuse toute altération", () => {
    const token = signUnsubscribeToken("Sara@Exemple.ma");
    expect(verifyUnsubscribeToken(token)).toBe("sara@exemple.ma");
    const [payload, sig] = token.split(".");
    const other = Buffer.from("victime@exemple.ma").toString("base64url");
    expect(verifyUnsubscribeToken(`${other}.${sig}`)).toBeNull();
    expect(verifyUnsubscribeToken(`${payload}.${sig}x`)).toBeNull();
    expect(verifyUnsubscribeToken("n'importe quoi")).toBeNull();
    expect(unsubscribeUrlFor("a@b.ma", "https://app.exemple")).toContain("/api/public/prospect-unsubscribe/?t=");
  });
});

describe("page publique de désinscription", () => {
  const url = (token: string) => `http://localhost/api/public/prospect-unsubscribe/?t=${encodeURIComponent(token)}`;

  it("GET n'écrit rien (les analyseurs de liens ouvrent les liens) et propose un bouton POST", async () => {
    const res = await unsubGet(new NextRequest(url(signUnsubscribeToken("a@exemple.ma"))));
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("Me désinscrire");
    expect(h.suppress).not.toHaveBeenCalled();
  });

  it("POST inscrit l'adresse dans la liste d'exclusion ; un jeton faux est refusé", async () => {
    const ok = await unsubPost(new NextRequest(url(signUnsubscribeToken("A@exemple.ma")), { method: "POST" }));
    expect(ok.status).toBe(200);
    expect(h.suppress).toHaveBeenCalledWith("a@exemple.ma", "UNSUBSCRIBED");
    const bad = await unsubPost(new NextRequest(url("faux.jeton"), { method: "POST" }));
    expect(bad.status).toBe(400);
    expect(h.suppress).toHaveBeenCalledTimes(1);
  });
});

describe("webhook Resend", () => {
  const event = JSON.stringify({ type: "email.clicked", data: { email_id: "re_123" } });
  const post = (body: string, headers: Record<string, string> = {}) =>
    webhookPost(new NextRequest("http://localhost/api/public/resend-webhook/", { method: "POST", body, headers }));

  it("404 sans secret configuré ; 401 avec une signature fausse ou périmée", async () => {
    expect((await post(event, svix(event))).status).toBe(404);
    process.env.RESEND_WEBHOOK_SECRET = SECRET;
    expect((await post(event, { ...svix(event), "svix-signature": "v1,AAAA" })).status).toBe(401);
    expect((await post(event, svix(event, { ts: Math.floor(Date.now() / 1000) - 3600 }))).status).toBe(401);
    expect((await post(`${event} `, svix(event))).status).toBe(401);
    expect(h.apply).not.toHaveBeenCalled();
  });

  it("applique un événement signé, ignore les types inconnus", async () => {
    process.env.RESEND_WEBHOOK_SECRET = SECRET;
    expect((await post(event, svix(event))).status).toBe(200);
    expect(h.apply).toHaveBeenCalledWith("re_123", "clicked");
    const other = JSON.stringify({ type: "email.sent", data: { email_id: "re_9" } });
    expect(await (await post(other, svix(other))).json()).toMatchObject({ ignored: true });
    expect(h.apply).toHaveBeenCalledTimes(1);
  });

  it("fonctions pures : signature multiple et événements utiles", () => {
    const body = "{}";
    const headers = svix(body);
    expect(verifySvixSignature({ secret: SECRET, body, id: headers["svix-id"], timestamp: headers["svix-timestamp"], signature: `v1,zzzz ${headers["svix-signature"]}` })).toBe(true);
    expect(parseResendEvent({ type: "email.bounced", data: { email_id: "x" } })).toEqual({ kind: "bounced", emailId: "x" });
    expect(parseResendEvent({ type: "email.sent", data: { email_id: "x" } })).toBeNull();
    expect(parseResendEvent(null)).toBeNull();
  });
});

describe("routes d'administration et cron", () => {
  const post = (body: unknown) =>
    new NextRequest("http://localhost/api/admin/prospects/campaigns/", {
      method: "POST",
      headers: { "content-type": "application/json", "sec-fetch-site": "same-origin", origin: "http://localhost" },
      body: JSON.stringify(body),
    });

  it("401 sans session, 403 hors super administrateur", async () => {
    h.auth.kind = "anonymous";
    expect((await listGet(new NextRequest("http://localhost/api/admin/prospects/campaigns/"))).status).toBe(401);
    expect((await createPost(post({ name: "a", subject: "b" }))).status).toBe(401);
    h.auth.kind = "other-role";
    expect((await listGet(new NextRequest("http://localhost/api/admin/prospects/campaigns/"))).status).toBe(403);
    expect((await createPost(post({ name: "a", subject: "b" }))).status).toBe(403);
  });

  it("le cron répond 404 sans secret valide", async () => {
    const res = await cronPost(new NextRequest("http://localhost/api/cron/prospect-campaigns/", { method: "POST", headers: { authorization: "Bearer nope" } }));
    expect(res.status).toBe(404);
  });
});

describe("validation d'une campagne", () => {
  it("exige nom et objet, borne la cadence et refuse une catégorie inconnue", () => {
    expect(parseCampaignInput({ name: "", subject: "x" }).ok).toBe(false);
    expect(parseCampaignInput({ name: "a", subject: "" }).ok).toBe(false);
    expect(parseCampaignInput({ name: "a", subject: "b", perRun: 0 }).ok).toBe(false);
    expect(parseCampaignInput({ name: "a", subject: "b", perRun: 101 }).ok).toBe(false);
    expect(parseCampaignInput({ name: "a", subject: "b", categories: ["pirate"] }).ok).toBe(false);
    const ok = parseCampaignInput({ name: "a\nb", subject: "s", cities: ["Casablanca", "casablanca"], categories: ["beauty"], content: { message: "m" } });
    expect(ok).toMatchObject({ ok: true, value: { name: "a b", cities: ["Casablanca"], perRun: 50 } });
  });

  it("refuse une programmation passée ou trop lointaine", () => {
    const now = new Date("2026-12-05T10:00:00Z");
    expect(parseScheduledFor(undefined, now)).toMatchObject({ ok: true });
    expect(parseScheduledFor("2026-12-01T10:00:00Z", now).ok).toBe(false);
    expect(parseScheduledFor("2027-06-01T10:00:00Z", now).ok).toBe(false);
    expect(parseScheduledFor("2026-12-06T10:00:00Z", now).ok).toBe(true);
  });
});
