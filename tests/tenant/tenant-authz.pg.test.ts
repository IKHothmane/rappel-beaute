import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { GET as whatsappDiagnostics } from "@/app/api/whatsapp/diagnostics/route";
import { DELETE as planningDelete, GET as planningGet, PATCH as planningPatch, POST as planningPost } from "@/app/api/planning/route";
import { GET as loyaltyGet } from "@/app/api/loyalty/route";
import { GET as customerLoyaltyGet } from "@/app/api/customers/[id]/loyalty/route";
import { GET as analyticsStaffGet } from "@/app/api/analytics/staff/route";
import { executeAITool } from "@/lib/ai/tools";
import { resolveStaffIdForUser } from "@/lib/db/commissions";
import { diagnoseMetaWhatsAppConnection } from "@/lib/whatsapp/send";
import { issueLoyaltyCard, listVisitCards } from "@/lib/loyalty/cards";
import type { AIRequestContext } from "@/types/ai";
import { insertTestAppointment, testPool } from "../helpers/db";
import {
  EMAILS,
  IDS,
  ORG_A,
  authedRequest,
  hasTestDatabase,
  removeTenantFixtures,
  setupTenantFixtures,
} from "./tenant-fixtures";

const run = hasTestDatabase ? describe : describe.skip;

const SECRET_TOKEN = "EAABsecretMetaToken0123456789zz";
const PHONE_NUMBER_ID = "109876543210987";

/* -------------------------------------------------------------------------- */
/* Z-3 : diagnostic WhatsApp                                                  */
/* -------------------------------------------------------------------------- */
run("Z-3 : /api/whatsapp/diagnostics", () => {
  beforeAll(setupTenantFixtures);
  afterAll(removeTenantFixtures);
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  function stubMeta() {
    vi.stubEnv("WHATSAPP_ACCESS_TOKEN", SECRET_TOKEN);
    vi.stubEnv("WHATSAPP_PHONE_NUMBER_ID", PHONE_NUMBER_ID);
    const calls: Array<{ url: string; headers: Record<string, string>; body: string }> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: unknown, init?: { headers?: Record<string, string>; body?: string }) => {
        calls.push({ url: String(input), headers: init?.headers ?? {}, body: init?.body ?? "" });
        return new Response(JSON.stringify({ id: PHONE_NUMBER_ID, data: { app_id: "1" } }), { status: 200 });
      }),
    );
    return calls;
  }

  it.each([
    ["OWNER", IDS.ownerA],
    ["MANAGER", IDS.managerA],
    ["STAFF", IDS.staffA],
  ])("%s : réponse minimale, aucun jeton, identifiant de numéro ni métadonnée Meta", async (_role, userId) => {
    stubMeta();
    const res = await whatsappDiagnostics(await authedRequest(userId, "/api/whatsapp/diagnostics"));
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(Object.keys(JSON.parse(text)).sort()).toEqual(["configured", "operational"]);
    expect(JSON.parse(text)).toEqual({ configured: true, operational: true });
    for (const secret of [SECRET_TOKEN, SECRET_TOKEN.slice(0, 7), SECRET_TOKEN.slice(-4), PHONE_NUMBER_ID]) {
      expect(text).not.toContain(secret);
    }
    for (const key of ["maskedToken", "phoneNumberId", "tokenOwner", "tokenDebug", "phoneCheck"]) {
      expect(text).not.toContain(key);
    }
  });

  it("CASHIER (sans droit WhatsApp) : 403", async () => {
    stubMeta();
    const res = await whatsappDiagnostics(await authedRequest(IDS.cashierA, "/api/whatsapp/diagnostics"));
    expect(res.status).toBe(403);
  });

  it("non configuré : statut booléen sans appel à Meta", async () => {
    vi.stubEnv("WHATSAPP_ACCESS_TOKEN", "");
    vi.stubEnv("WHATSAPP_PHONE_NUMBER_ID", "");
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    const res = await whatsappDiagnostics(await authedRequest(IDS.ownerA, "/api/whatsapp/diagnostics"));
    expect(await res.json()).toEqual({ configured: false, operational: false });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("le diagnostic complet n'envoie jamais le jeton dans une URL (en-tête Authorization, corps pour debug_token)", async () => {
    const calls = stubMeta();
    await diagnoseMetaWhatsAppConnection();
    expect(calls.length).toBeGreaterThanOrEqual(3);
    for (const call of calls) {
      expect(call.url).not.toContain(SECRET_TOKEN);
      expect(call.url).not.toContain("access_token");
      expect(call.headers.Authorization).toBe(`Bearer ${SECRET_TOKEN}`);
    }
    const debug = calls.find((c) => c.url.includes("/debug_token"));
    expect(debug).toBeTruthy();
    expect(debug!.url).not.toContain("input_token");
    expect(debug!.body).toContain("input_token=");
  });
});

/* -------------------------------------------------------------------------- */
/* Z-4 : outils IA et portée analytique                                       */
/* -------------------------------------------------------------------------- */
run("Z-4 : outils IA alignés sur getAnalyticsScope", () => {
  const aiCtx = (userId: string, role: AIRequestContext["role"], org = ORG_A): AIRequestContext => ({
    organizationId: org,
    userId,
    role,
    planCode: null,
    userDisplayName: "Test",
  });

  beforeAll(async () => {
    await setupTenantFixtures();
    const now = Date.now();
    // CA de l'employée liée au compte STAFF (A1) et de sa collègue (A2), terminés ce mois-ci.
    await insertTestAppointment({
      organizationId: ORG_A,
      customerId: IDS.customerA,
      serviceId: IDS.serviceA1,
      staffId: IDS.staffA1,
      resourceId: null,
      price: 111,
      status: "COMPLETED",
      startAt: new Date(now - 40 * 60_000),
      endAt: new Date(now - 20 * 60_000),
    });
    await insertTestAppointment({
      organizationId: ORG_A,
      customerId: IDS.customerA,
      serviceId: IDS.serviceA1,
      staffId: IDS.staffA2,
      resourceId: null,
      price: 999,
      status: "COMPLETED",
      startAt: new Date(now - 100 * 60_000),
      endAt: new Date(now - 80 * 60_000),
    });
  });
  afterAll(removeTenantFixtures);

  const staffIdsIn = (data: unknown): string[] =>
    (data as Array<{ staffId: string }>).map((row) => row.staffId).sort();

  it("OWNER : voit les employées de son institut (et seulement celles-ci)", async () => {
    const res = await executeAITool(aiCtx(IDS.ownerA, "OWNER"), "getStaffPerformance");
    expect(res.ok).toBe(true);
    const ids = staffIdsIn(res.data);
    expect(ids).toContain(IDS.staffA1);
    expect(ids).toContain(IDS.staffA2);
    expect(ids).not.toContain(IDS.staffB1);
  });

  it("STAFF : seules ses propres données, jamais le CA ni les commissions d'une collègue", async () => {
    const res = await executeAITool(aiCtx(IDS.staffA, "STAFF"), "getStaffPerformance");
    expect(res.ok).toBe(true);
    expect(staffIdsIn(res.data)).toEqual([IDS.staffA1]);
    const text = JSON.stringify(res.data);
    expect(text).not.toContain(IDS.staffA2);
    expect(text).not.toContain("Lamia");
    expect(text).not.toContain("999");
  });

  it("STAFF : les statistiques de rendez-vous sont filtrées sur ses rendez-vous", async () => {
    const own = await executeAITool(aiCtx(IDS.staffA, "STAFF"), "getAppointments");
    const all = await executeAITool(aiCtx(IDS.ownerA, "OWNER"), "getAppointments");
    expect(own.ok).toBe(true);
    expect(all.ok).toBe(true);
    expect(JSON.stringify(own.data)).not.toEqual(JSON.stringify(all.data));
  });

  it("STAFF sans fiche employée liée : refus, aucune donnée de l'institut", async () => {
    const res = await executeAITool(aiCtx(IDS.staffNoEmailA, "STAFF"), "getStaffPerformance");
    expect(res).toMatchObject({ ok: false });
    expect(res.data).toBeUndefined();
  });

  it("STAFF : outils réservés à la portée complète refusés (inventaire, marketing, avis)", async () => {
    for (const tool of ["getInventory", "getMarketingStats", "getReviewStats"] as const) {
      const res = await executeAITool(aiCtx(IDS.staffA, "STAFF"), tool);
      expect(res.ok, tool).toBe(false);
      expect(res.data, tool).toBeUndefined();
    }
  });

  it("CASHIER : analytique hors encaissements refusée, CA global refusé", async () => {
    for (const tool of [
      "getStaffPerformance",
      "getCustomers",
      "getCustomerStats",
      "getAppointments",
      "getLoyaltyStats",
      "getInventory",
      "getMarketingStats",
      "getReviewStats",
      "getRevenue",
      "getDashboard",
    ] as const) {
      const res = await executeAITool(aiCtx(IDS.cashierA, "CASHIER"), tool);
      expect(res.ok, tool).toBe(false);
      expect(res.data, tool).toBeUndefined();
    }
  });

  it("l'API /api/analytics/staff reste cohérente : STAFF sans fiche liée : 403", async () => {
    const res = await analyticsStaffGet(await authedRequest(IDS.staffNoEmailA, "/api/analytics/staff"));
    expect(res.status).toBe(403);
  });
});

/* -------------------------------------------------------------------------- */
/* Z-5 : rattachement User -> Staff                                           */
/* -------------------------------------------------------------------------- */
run("Z-5 : resolveStaffIdForUser", () => {
  beforeAll(setupTenantFixtures);
  afterAll(removeTenantFixtures);

  const user = (email: string | null | undefined, firstName = "Zineb", lastName = "Tnt") => ({ email, firstName, lastName });

  it("e-mail vide, absent ou blanc : aucune fiche (jamais celle d'une collègue sans e-mail)", async () => {
    for (const email of ["", "   ", null, undefined]) {
      expect(await resolveStaffIdForUser(ORG_A, user(email)), String(email)).toBeNull();
      // Même avec le nom exact d'une collègue sans e-mail.
      expect(await resolveStaffIdForUser(ORG_A, user(email, "Lamia", "Tnt")), String(email)).toBeNull();
    }
  });

  it("e-mail correspondant : la fiche de l'institut, sans tenir compte de la casse", async () => {
    expect(await resolveStaffIdForUser(ORG_A, user(EMAILS.staffA1.toUpperCase(), "X", "Y"))).toBe(IDS.staffA1);
  });

  it("e-mail d'une employée d'un autre institut : aucune fiche", async () => {
    expect(await resolveStaffIdForUser(ORG_A, user("staff@tnt-b.test", "X", "Y"))).toBeNull();
  });

  it("deux fiches avec le même e-mail : aucun lien (pas de LIMIT 1 arbitraire)", async () => {
    await testPool.query(
      `INSERT INTO "Staff" (id, "organizationId", "firstName", "lastName", email, status, "updatedAt")
       VALUES ('tnt_staff_dup', $1, 'Doublon', 'Tnt', $2, 'ACTIVE'::"StaffStatus", NOW())`,
      [ORG_A, EMAILS.staffA1],
    );
    try {
      expect(await resolveStaffIdForUser(ORG_A, user(EMAILS.staffA1))).toBeNull();
    } finally {
      await testPool.query(`DELETE FROM "Staff" WHERE id = 'tnt_staff_dup'`);
    }
  });

  it("repli par nom : seulement si la fiche est unique et sans e-mail propre", async () => {
    // Lamia Tnt (A2) est unique, sans e-mail, et aucun utilisateur ne porte ce nom : lien accepté.
    expect(await resolveStaffIdForUser(ORG_A, user("lamia@tnt-a.test", "Lamia", "Tnt"))).toBe(IDS.staffA2);
    // Fiche avec un autre e-mail : jamais rapprochée par le nom.
    expect(await resolveStaffIdForUser(ORG_A, user("autre@tnt-a.test", "Samira", "Tnt"))).toBeNull();
    // Deux fiches homonymes sans e-mail : ambigu.
    await testPool.query(
      `INSERT INTO "Staff" (id, "organizationId", "firstName", "lastName", status, "updatedAt")
       VALUES ('tnt_staff_homonym', $1, 'Lamia', 'Tnt', 'ACTIVE'::"StaffStatus", NOW())`,
      [ORG_A],
    );
    try {
      expect(await resolveStaffIdForUser(ORG_A, user("lamia@tnt-a.test", "Lamia", "Tnt"))).toBeNull();
    } finally {
      await testPool.query(`DELETE FROM "Staff" WHERE id = 'tnt_staff_homonym'`);
    }
  });
});

/* -------------------------------------------------------------------------- */
/* Z-8 : écritures de /api/planning                                           */
/* -------------------------------------------------------------------------- */
run("Z-8 : /api/planning réservé aux rôles qui gèrent le personnel", () => {
  beforeAll(setupTenantFixtures);
  afterAll(removeTenantFixtures);

  const closureBody = { kind: "closure", startAt: "2031-05-01T00:00:00.000Z", endAt: "2031-05-02T00:00:00.000Z", reason: "tnt" };
  const closures = async () =>
    (await testPool.query(`SELECT id FROM "OrganizationClosure" WHERE "organizationId" = $1 AND reason = 'tnt'`, [ORG_A])).rowCount;
  let closureId = "";

  it("STAFF : POST (fermeture / heures supplémentaires / remplacement) : 403 sans écriture", async () => {
    for (const body of [
      closureBody,
      { kind: "overtime", staffId: IDS.staffA1, startAt: closureBody.startAt, endAt: closureBody.endAt },
      { kind: "replacement", absentStaffId: IDS.staffA1, substituteStaffId: IDS.staffA2, startAt: closureBody.startAt, endAt: closureBody.endAt },
    ]) {
      const res = await planningPost(await authedRequest(IDS.staffA, "/api/planning", { method: "POST", body }));
      expect(res.status, String(body.kind)).toBe(403);
    }
    expect(await closures()).toBe(0);
    const overtimes = await testPool.query(`SELECT id FROM "StaffOvertime" WHERE "organizationId" = $1`, [ORG_A]);
    expect(overtimes.rowCount).toBe(0);
  });

  it("OWNER et MANAGER : POST autorisé (flux légitime inchangé)", async () => {
    const res = await planningPost(await authedRequest(IDS.ownerA, "/api/planning", { method: "POST", body: closureBody }));
    expect(res.status).toBe(201);
    closureId = (await res.json()).id;
    const manager = await planningPost(
      await authedRequest(IDS.managerA, "/api/planning", { method: "POST", body: { ...closureBody, reason: "tnt" } }),
    );
    expect(manager.status).toBe(201);
    expect(await closures()).toBe(2);
  });

  it("STAFF : PATCH et DELETE : 403, la fermeture existe toujours ; la lecture reste ouverte", async () => {
    const del = await planningDelete(
      await authedRequest(IDS.staffA, `/api/planning?kind=closure&id=${closureId}`, { method: "DELETE" }),
    );
    expect(del.status).toBe(403);
    const patch = await planningPatch(
      await authedRequest(IDS.staffA, "/api/planning", { method: "PATCH", body: { kind: "overtime", id: "x" } }),
    );
    expect(patch.status).toBe(403);
    expect(await closures()).toBe(2);

    const read = await planningGet(await authedRequest(IDS.staffA, "/api/planning"));
    expect(read.status).toBe(200);
  });

  it("OWNER : DELETE autorisé", async () => {
    const del = await planningDelete(
      await authedRequest(IDS.ownerA, `/api/planning?kind=closure&id=${closureId}`, { method: "DELETE" }),
    );
    expect(del.status).toBe(200);
    expect(await closures()).toBe(1);
  });
});

/* -------------------------------------------------------------------------- */
/* Z-10 : jetons de cartes et paiements d'une cliente                         */
/* -------------------------------------------------------------------------- */
run("Z-10 : GET /api/loyalty et /api/customers/:id/loyalty", () => {
  let publicToken = "";
  beforeAll(async () => {
    await setupTenantFixtures();
    publicToken = (await issueLoyaltyCard(ORG_A, IDS.customerA)).publicToken;
  });
  afterAll(removeTenantFixtures);

  const cards = async (userId: string, query = "") => {
    const res = await loyaltyGet(await authedRequest(userId, `/api/loyalty${query}`));
    expect(res.status).toBe(200);
    const text = await res.text();
    return { text, json: JSON.parse(text) as { visitCards: Array<Record<string, unknown>> } };
  };

  it("OWNER et MANAGER : publicToken conservé (écran fidélité inchangé)", async () => {
    for (const userId of [IDS.ownerA, IDS.managerA]) {
      const { json } = await cards(userId);
      const card = json.visitCards.find((c) => c.customerId === IDS.customerA);
      expect(card?.publicToken).toBe(publicToken);
      expect(card?.cardCode).toBeTruthy();
    }
  });

  it("STAFF et CASHIER : aucun publicToken, cardCode conservé", async () => {
    for (const userId of [IDS.staffA, IDS.cashierA]) {
      const { text, json } = await cards(userId);
      const card = json.visitCards.find((c) => c.customerId === IDS.customerA);
      expect(card, userId).toBeTruthy();
      expect(card).not.toHaveProperty("publicToken");
      expect(typeof card?.cardCode).toBe("string");
      expect(text).not.toContain(publicToken);
    }
  });

  it("page des rôles limités plafonnée, page des gérants inchangée", async () => {
    const extra = ["tnt_cus_x1", "tnt_cus_x2", "tnt_cus_x3"];
    for (const [i, id] of extra.entries()) {
      await testPool.query(
        `INSERT INTO "Customer" (id, "organizationId", "firstName", "lastName", phone, status, "updatedAt")
         VALUES ($1, $2, 'Cliente', $1, $3, 'ACTIVE', NOW())`,
        [id, ORG_A, `0600000X0${i}`],
      );
      await issueLoyaltyCard(ORG_A, id);
    }
    const limited = await listVisitCards(ORG_A, { limit: 1000, maxLimit: 2 });
    expect(limited.cards).toHaveLength(2);
    expect(limited.total).toBe(4);
    const full = await listVisitCards(ORG_A, { limit: 1000 });
    expect(full.cards).toHaveLength(4);
    expect(full.cards.every((c) => c.publicToken === undefined)).toBe(true);
    const owner = await cards(IDS.ownerA, "?limit=1000");
    expect(owner.json.visitCards).toHaveLength(4);
  });

  it("customers/:id/loyalty?section=payments : réservé à la lecture de la caisse", async () => {
    const path = `/api/customers/${IDS.customerA}/loyalty?section=payments`;
    const ctx = { params: Promise.resolve({ id: IDS.customerA }) };
    expect((await customerLoyaltyGet(await authedRequest(IDS.staffA, path), ctx)).status).toBe(403);
    expect((await customerLoyaltyGet(await authedRequest(IDS.cashierA, path), ctx)).status).toBe(200);
    expect((await customerLoyaltyGet(await authedRequest(IDS.ownerA, path), ctx)).status).toBe(200);
    // La section fidélité (écran client) reste ouverte à STAFF.
    const loyalty = await customerLoyaltyGet(
      await authedRequest(IDS.staffA, `/api/customers/${IDS.customerA}/loyalty?section=loyalty`),
      ctx,
    );
    expect(loyalty.status).toBe(200);
  });
});
