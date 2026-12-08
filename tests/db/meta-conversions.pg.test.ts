import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { Client, type Pool } from "pg";
import { appPool, prepareRoles, rolesAdminUrl } from "./role-pools";

const adminUrl = rolesAdminUrl();
const ORG = `org_meta_${Date.now().toString(36)}`;

describe.skipIf(!adminUrl)("MetaConversionEvent : file, droits et reprise", () => {
  let admin: Client;
  let pool: Pool;
  let restore: () => void;
  let meta: typeof import("@/lib/meta/conversions");
  let scope: typeof import("@/lib/db/tenant-context");

  beforeAll(async () => {
    admin = new Client({ connectionString: adminUrl });
    await admin.connect();
    restore = await prepareRoles(admin, adminUrl);
    pool = appPool(adminUrl);
    (globalThis as unknown as { pgPool?: Pool }).pgPool = pool;
    vi.resetModules();
    meta = await import("@/lib/meta/conversions");
    scope = await import("@/lib/db/tenant-context");
  });

  afterAll(async () => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    await admin?.query(`DELETE FROM "Subscription" WHERE "organizationId" = $1`, [ORG]);
    await admin?.query(`DELETE FROM "Organization" WHERE id = $1`, [ORG]);
    await pool?.end();
    delete (globalThis as unknown as { pgPool?: Pool }).pgPool;
    restore?.();
    await admin?.end();
  });

  const asSignup = <T>(fn: () => Promise<T>) =>
    scope.runInScope({ kind: "public", reason: "test", organizationId: ORG }, fn);

  it("inscription (rappel_public) : deux événements, une seule fois ; puis envoi par rappel_job", async () => {
    await admin.query(`INSERT INTO "Organization" (id, name, slug, "updatedAt") VALUES ($1, 'Meta test', $1, NOW())`, [ORG]);
    await admin.query(
      `INSERT INTO "Subscription" (id, "organizationId", "planId", status, "priceSnapshot", "startedAt", "currentPeriodStart",
                                  "currentPeriodEnd", "trialEndsAt", "updatedAt")
       SELECT $2, $1, id, 'TRIAL', price, NOW(), NOW(), NOW() + INTERVAL '15 days', NOW() + INTERVAL '15 days', NOW() FROM "Plan" LIMIT 1`,
      [ORG, `sub_${ORG}`],
    );

    const enqueue = () =>
      asSignup(async () => {
        const client = await pool.connect();
        try {
          await client.query("BEGIN");
          const result = await meta.enqueueSignupConversions(client, { organizationId: ORG, context: {}, phone: "0612345678" });
          await client.query("COMMIT");
          return result;
        } finally {
          client.release();
        }
      });
    expect(await enqueue()).toEqual({ trialStarted: true });
    expect(await enqueue()).toEqual({ trialStarted: false });
    const { rows } = await admin.query(`SELECT "eventId" FROM "MetaConversionEvent" WHERE "organizationId" = $1 ORDER BY 1`, [ORG]);
    expect(rows.map((r) => r.eventId)).toEqual([`cr-${ORG}`, `st-${ORG}`]);

    // Le rôle public écrit sans pouvoir relire ; rappel_app n'a aucun accès.
    await expect(asSignup(() => pool.query(`SELECT * FROM "MetaConversionEvent"`))).rejects.toMatchObject({ code: "42501" });
    await expect(
      scope.runInScope({ kind: "tenant", organizationId: ORG }, () => pool.query(`SELECT * FROM "MetaConversionEvent"`)),
    ).rejects.toMatchObject({ code: "42501" });

    vi.stubEnv("NEXT_PUBLIC_META_PIXEL_ID", "123456789012345");
    vi.stubEnv("META_CAPI_ACCESS_TOKEN", "jeton-de-test");
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(new Response("{}", { status: 503 })).mockImplementation(async () => new Response('{"events_received":1}')));
    const first = await scope.runAsJob("test", () => meta.processMetaConversions({ organizationId: ORG }));
    expect(first).toMatchObject({ sent: 1, retry: 1, dead: 0 });
    await admin.query(`UPDATE "MetaConversionEvent" SET "nextAttemptAt" = NOW() WHERE "organizationId" = $1`, [ORG]);
    expect(await scope.runAsJob("test", () => meta.processMetaConversions())).toMatchObject({ sent: 1 });

    const done = await admin.query(`SELECT status, "userData" FROM "MetaConversionEvent" WHERE "organizationId" = $1`, [ORG]);
    expect(done.rows).toEqual([{ status: "SENT", userData: {} }, { status: "SENT", userData: {} }]);
  });
});
