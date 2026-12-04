import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { listPublishedReviews, moderateInstituteReview, reportPublishedReview } from "@/lib/reviews/public-review";
import { testId, testPool } from "../helpers/db";

/**
 * Y-6 : un signalement public anonyme d'un avis publié est enregistré pour modération mais ne masque pas l'avis.
 * Le comportement côté institut (modération) reste inchangé.
 */
const run = process.env.DATABASE_URL ? describe : describe.skip;

run("signalement public d'un avis publié (Y-6)", () => {
  const suffix = testId("y6");
  const org = `org_${suffix}`;
  const slug = `y6-${suffix.slice(3)}`;
  const customer = `cust-${suffix}`;
  const review = `prev_${suffix}`;

  const row = async () =>
    (await testPool.query(`SELECT status::text AS status, "reportReason", "reportedAt" FROM "Review" WHERE id = $1`, [review])).rows[0];

  beforeAll(async () => {
    await testPool.query(`INSERT INTO "Organization" (id, name, slug, "updatedAt") VALUES ($1,$2,$3,NOW())`, [org, `Institut ${org}`, slug]);
    await testPool.query(
      `INSERT INTO "Customer" (id, "organizationId", "firstName", "lastName", phone, status, "updatedAt")
       VALUES ($1,$2,'Sara','Test',$3,'ACTIVE',NOW())`,
      [customer, org, `06${String(Date.now()).slice(-8)}`],
    );
    await testPool.query(
      `INSERT INTO "Review" (id, "organizationId", "customerId", rating, comment, status, "publishedAt", "updatedAt")
       VALUES ($1,$2,$3,5,'Excellent accueil et résultat parfait','PUBLISHED',NOW(),NOW())`,
      [review, org, customer],
    );
  });

  afterAll(async () => {
    await testPool.query(`DELETE FROM "AuditLog" WHERE "organizationId" = $1`, [org]).catch(() => null);
    await testPool.query(`DELETE FROM "Organization" WHERE id = $1`, [org]);
  });

  it("le signalement anonyme laisse l'avis PUBLISHED, visible, et enregistre le motif", async () => {
    expect(await reportPublishedReview(slug, review, "Propos injustifiés")).toBe(true);
    expect(await row()).toMatchObject({ status: "PUBLISHED", reportReason: "Propos injustifiés" });
    expect((await row()).reportedAt).toBeInstanceOf(Date);
    const list = await listPublishedReviews(slug);
    expect(list.reviews.map((r) => r.id)).toContain(review);
  });

  it("un second signalement ne réécrit pas le premier motif", async () => {
    expect(await reportPublishedReview(slug, review, "Autre motif")).toBe(true);
    expect(await row()).toMatchObject({ status: "PUBLISHED", reportReason: "Propos injustifiés" });
  });

  it("un autre institut (slug) ne peut pas signaler cet avis", async () => {
    expect(await reportPublishedReview("slug-inexistant", review, "Intrus")).toBe(false);
  });

  it("côté institut, la modération reste libre de masquer ou publier", async () => {
    const options = { organizationId: org, reviewId: review, actorId: "user_test", actorName: "Test" };
    expect(await moderateInstituteReview({ ...options, action: "report", reason: "Vérification" })).toBe(true);
    expect((await row()).status).toBe("REPORTED");
    expect(await moderateInstituteReview({ ...options, action: "publish" })).toBe(true);
    expect((await row()).status).toBe("PUBLISHED");
  });
});
