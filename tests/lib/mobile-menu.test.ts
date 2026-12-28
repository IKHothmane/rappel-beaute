import { describe, expect, it } from "vitest";
import { tenantMenuGroups } from "@/lib/mobile-menu";
import { canAccessNav, type AppRole } from "@/lib/rbac";
import { pathnameToNavKey } from "@/lib/subscriptions/nav-features";

const links = (role: AppRole, slug: string, salon3d = true, postVisit = true) =>
  tenantMenuGroups(role, slug, salon3d, postVisit).flatMap((group) => group.links);

describe("Menu mobile de l’institut", () => {
  it("utilise uniquement le slug de la session pour la réservation", () => {
    const a = links("OWNER", "institut-a").find((link) => link.href.startsWith("/book/"));
    const b = links("OWNER", "institut-b").find((link) => link.href.startsWith("/book/"));
    expect(a?.href).toBe("/book/institut-a/");
    expect(b?.href).toBe("/book/institut-b/");
    expect(links("OWNER", "").some((link) => link.href.startsWith("/book/"))).toBe(false);
  });
  it("encode le slug sans produire un autre chemin", () => {
    expect(links("OWNER", "a/b").find((link) => link.href.startsWith("/book/"))?.href).toBe("/book/a%2Fb/");
  });
  it.each(["OWNER", "MANAGER", "STAFF", "CASHIER", "ACCOUNTANT"] as AppRole[])("respecte les droits du rôle %s", (role) => {
    for (const link of links(role, "test")) {
      const key = pathnameToNavKey(link.href);
      if (key) expect(canAccessNav(role, key), link.href).toBe(true);
      if (link.href === "/onboarding/") expect(role).toBe("OWNER");
    }
  });
  it("place en premier les six modules quotidiens du propriétaire sans duplication", () => {
    const groups = tenantMenuGroups("OWNER", "test", true, true);
    expect(groups[0].title).toBe("Gestion quotidienne");
    expect(groups[0].links.map((link) => link.href)).toEqual([
      "/agenda/", "/customers/", "/cash-register/", "/inventory/", "/services/", "/staff/",
    ]);
    const hrefs = groups.flatMap((group) => group.links.map((link) => link.href));
    expect(new Set(hrefs).size).toBe(hrefs.length);
    expect(hrefs).toContain("/onboarding/");
    // Pas de page Abonnement sur mobile : la formule est dans l’onglet Abonnement des paramètres.
    expect(hrefs).not.toContain("/settings/subscription/");
    expect(hrefs).toContain("/settings/");
  });
  it("ne propose pas les modules indisponibles de l’institut", () => {
    const hrefs = links("OWNER", "test", false, false).map((link) => link.href);
    expect(hrefs).not.toContain("/salon-3d/");
    expect(hrefs).not.toContain("/post-visit/");
  });
  it("ne montre ni caisse ni stock aux employées et ne montre pas l’agenda aux caissiers", () => {
    const staff = links("STAFF", "test").map((link) => link.href);
    expect(staff).not.toContain("/cash-register/");
    expect(staff).not.toContain("/inventory/");
    expect(links("CASHIER", "test").map((link) => link.href)).not.toContain("/agenda/");
  });
});
