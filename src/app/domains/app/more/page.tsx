import type { Metadata } from "next";
import { CircleHelp } from "lucide-react";
import { AppPageHeader } from "@/components/app/AppUi";
import { PwaInstallCard } from "@/components/app/pwa-provider";
import { tenantMenuGroups } from "@/lib/mobile-menu";
import { MoreMenuLink } from "@/components/layout/more-menu-link";
import { RestartTutorialButton } from "@/components/tutorial/RestartTutorialButton";
import { getSession } from "@/lib/auth/session";
import { isAppSession } from "@/lib/auth/types";
import { isSalon3dEnabledForOrg } from "@/lib/salon-3d/access";
import { isPostVisitUiEnabled } from "@/lib/post-visit/access";
import { scopedPage } from "@/lib/http/route-scope";

export const metadata: Metadata = { title: "Menu" };

export default scopedPage("public", async function MorePage() {
  const session = await getSession();
  if (!session || !isAppSession(session)) return null;
  const orgSlug = session.orgSlug;
  // Rôle lu côté serveur : « Revoir le tutoriel » et « Configuration de l’institut » ne sont jamais rendus pour un
  // autre rôle que le propriétaire.
  const isOwner = session.role === "OWNER";
  const salon3dOk = isSalon3dEnabledForOrg(orgSlug);
  const groups = tenantMenuGroups(session.role, orgSlug, salon3dOk, isPostVisitUiEnabled());

  return (
    <>
      <AppPageHeader
        title="Menu complet"
        description="Gérez tout votre institut, simplement."
      />
      <div className="rb-mobile-menu space-y-5">
        {groups.map((g) => (
          <section key={g.title}>
            <h2 className="rb-menu-heading mb-2 px-1 text-sm font-semibold text-ink/75">
              {g.title}
            </h2>
            <ul className="rb-menu-grid">
              {g.links.map((l) => (
                <li key={l.href}>
                  <MoreMenuLink href={l.href} label={l.label} planKey={l.planKey} />
                </li>
              ))}
              {isOwner && g.title === "Compte et configuration" ? (
                <li>
                  <RestartTutorialButton className="rb-menu-tile w-full text-left">
                    <span className="rb-menu-icon"><CircleHelp size={18} aria-hidden /></span>
                    <span>Revoir le tutoriel</span>
                  </RestartTutorialButton>
                </li>
              ) : null}
            </ul>
          </section>
        ))}
        <PwaInstallCard />
      </div>
    </>
  );
});
