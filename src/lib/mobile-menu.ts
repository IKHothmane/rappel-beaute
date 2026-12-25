import { canAccessNav, type AppRole } from "@/lib/rbac";
import { pathnameToNavKey } from "@/lib/subscriptions/nav-features";

type MoreLink = { href: string; label: string; planKey?: string };

/** Entrée réservée au propriétaire : sa progression n'existe pas pour les autres rôles. */
const OWNER_ONLY_HREFS = new Set(["/onboarding/", "/settings/subscription/"]);

const GROUPS: { title: string; links: MoreLink[] }[] = [
  {
    title: "Gestion",
    links: [
      { href: "/agenda/", label: "Agenda" },
      { href: "/customers/", label: "Clientes" },
      { href: "/services/", label: "Services" },
      { href: "/staff/", label: "Équipe & Planning" },
      { href: "/salon-3d/", label: "Plan 3D" },
      { href: "/resources/", label: "Ressources" },
    ],
  },
  {
    title: "Stock & finance",
    links: [
      { href: "/inventory/", label: "Stock" },
      { href: "/suppliers/", label: "Fournisseurs" },
      { href: "/purchases/", label: "Achats" },
      { href: "/cash-register/", label: "Caisse & paiements" },
      { href: "/expenses/", label: "Dépenses" },
      { href: "/payments/", label: "Paiements" },
      { href: "/commissions/", label: "Commissions" },
    ],
  },
  {
    title: "Croissance",
    links: [
      { href: "/post-visit/", label: "Post-prestation", planKey: "post-visit" },
      { href: "/loyalty/", label: "Fidélité" },
      { href: "/promotions/", label: "Promotions" },
      { href: "/reviews/", label: "Avis" },
      { href: "/messages-whatsapp/", label: "WhatsApp" },
      { href: "/marketing/", label: "Campagnes" },
      { href: "/reactivation/", label: "Réactivation" },
      { href: "/gift-cards/", label: "Cartes cadeaux" },
    ],
  },
  {
    title: "Pilotage",
    links: [
      { href: "/analytics/", label: "Statistiques" },
      { href: "/ai/", label: "Assistant" },
      { href: "/notifications/", label: "Notifications" },
      { href: "/support/", label: "Aide & Support" },
      { href: "/settings/subscription/", label: "Abonnement" },
      { href: "/settings/", label: "Paramètres" },
      { href: "/settings/users/", label: "Utilisateurs" },
      { href: "/onboarding/", label: "Configuration de l’institut" },
      { href: "/profile/", label: "Mon profil" },
      { href: "/security/", label: "Sécurité" },
      { href: "/book/", label: "Réservation publique" },
    ],
  },
];

/** All navigation is derived from the signed session; no hard-coded institute. */
export function tenantMenuGroups(role: AppRole, orgSlug: string, salon3dOk: boolean, postVisitOk: boolean) {
  const isOwner = role === "OWNER";
  const permitted = GROUPS.map((g) => ({
    ...g,
    links: g.links.filter(
      (l) =>
        (l.href !== "/book/" || Boolean(orgSlug)) &&
        (l.href === "/book/" || l.href === "/onboarding/" || canAccessNav(role, pathnameToNavKey(l.href) ?? "")) &&
        (isOwner || !OWNER_ONLY_HREFS.has(l.href)) &&
        (l.href !== "/salon-3d/" || salon3dOk) &&
        (l.href !== "/post-visit/" || postVisitOk),
    ).map((link) => link.href === "/book/" ? { ...link, href: "/book/" + encodeURIComponent(orgSlug) + "/" } : link),
  })).filter((g) => g.links.length > 0);
  const ordered = permitted.flatMap((group) => group.links);
  const dailyKeys = ["/agenda/", "/customers/", "/cash-register/", "/inventory/", "/services/", "/staff/"];
  const pilotKeys = ["/loyalty/", "/analytics/", "/settings/subscription/", "/settings/"];
  const select = (keys: string[]) => keys.flatMap((href) => ordered.filter((link) => link.href === href));
  const top = [
    { title: "Gestion quotidienne", links: select(dailyKeys) },
    { title: "Pilotage", links: select(pilotKeys) },
  ].filter((group) => group.links.length > 0);
  const pinned = new Set([...dailyKeys, ...pilotKeys]);
  return [...top, ...permitted.map((group) => ({
    title: group.title === "Pilotage" ? "Compte et configuration" : group.title === "Gestion" ? "Organisation" : group.title,
    links: group.links.filter((link) => !pinned.has(link.href)),
  })).filter((group) => group.links.length > 0)];
}
