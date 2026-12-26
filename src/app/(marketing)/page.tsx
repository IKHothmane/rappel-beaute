import ModulesSection from "@/components/home/ModulesSection";
import PilotageSection from "@/components/home/PilotageSection";
import FreeTrialSection from "@/components/home/FreeTrialSection";
import type { Metadata } from "next";
import PerspectiveTunnelHero from "@/components/ui/perspective-tunnel-hero";
import PricingSection from "@/components/sections/PricingSection";
import ApplicationShowcase from "@/components/sections/ApplicationShowcase";
import MoroccoPaymentsSection from "@/components/sections/MoroccoPaymentsSection";
import WhatsAppSection from "@/components/sections/WhatsAppSection";
import { Ico, type IcoName } from "@/components/www/home/Ico";
import { JsonLd } from "@/components/www/JsonLd";
import { faqPageJsonLd, marketingPageMetadata } from "@/lib/seo";
import { PUBLIC_OFFER } from "@/lib/site";
import { HOME_FAQS } from "@/lib/home-faq";
import FaqSection from "@/components/sections/FaqSection";
import "./home.css";
import "./fonctionnalites/fonctionnalites.css";

export const dynamic = "force-static";

export const metadata: Metadata = marketingPageMetadata({
  title: "Logiciel institut de beauté au Maroc | Rappel Beauty",
  description: `Logiciel pour instituts de beauté au Maroc : rendez-vous, clientes, caisse, stock et réservation. Essai gratuit ${PUBLIC_OFFER.trialDays} jours.`,
  canonical: "/",
});

const TUNNEL_IMAGES = [
  { src: "/site/rappelbeauty-agenda-pc-complet-2200x1270.webp", title: "Agenda" },
  { src: "/site/rappelbeauty-clientes-pc-reel.webp", title: "Clientes" },
  { src: "/site/rappelbeauty-caisse-pc-reel.webp", title: "Caisse" },
  { src: "/site/rappelbeauty-produits-stock-pc-reel.webp", title: "Stock" },
  { src: "/site/rappelbeauty-planning-pc-reel.webp", title: "Équipe" },
  { src: "/site/rappelbeauty-analytics-pc-reel.webp", title: "Analyses" },
  { src: "/site/rappelbeauty-dashboard-pc-reel.webp", title: "Tableau de bord" },
  { src: "/site/rappelbeauty-fidelite-pc-reel.webp", title: "Fidélité" },
  { src: "/site/rappelbeauty-services-pc-reel.webp", title: "Services" },
] as const;

const BENEFITS: readonly { icon: IcoName; title: string; text: string }[] = [
  { icon: "handset", title: "Rappels WhatsApp", text: "Un message prêt pour chaque rendez-vous" },
  { icon: "cash", title: "Caisse rapprochée", text: "Espèces, carte et virement chaque soir" },
  { icon: "box", title: "Stock suivi", text: "Alertes avant la rupture" },
  { icon: "gift", title: "Fidélité QR", text: "Sans application à installer" },
];

export default function HomePage() {
  return (
    <>
      <div className="fn">
        <JsonLd data={faqPageJsonLd(HOME_FAQS)} />

        <PerspectiveTunnelHero
          images={TUNNEL_IMAGES}
          eyebrow="Logiciel de gestion · Instituts de beauté au Maroc"
          title={
            <>
              Le logiciel des instituts de beauté <span>qui veulent grandir</span>
            </>
          }
          description="Agenda, caisse, stock, équipe et fidélité réunis dans un seul logiciel. Moins de rendez-vous oubliés, une caisse juste chaque soir et une vision claire de ce que rapporte votre institut."
        />
      </div>
      <div className="hm">
        <div className="benefits">
          <h2 className="sr-only">Les points forts de Rappel Beauty</h2>
          <div className="wrap">
            {BENEFITS.map((b) => (
              <div className="benefit" key={b.title}>
                <span className="ic">
                  <Ico name={b.icon} />
                </span>
                <div>
                  <h3>{b.title}</h3>
                  <p>{b.text}</p>
                </div>
              </div>
            ))}
          </div>
        </div>

        <ApplicationShowcase />

        <WhatsAppSection />

        <ModulesSection />

        <MoroccoPaymentsSection />

        <PilotageSection />

        <PricingSection />

        <FaqSection />

        <FreeTrialSection />
      </div>
    </>
  );
}
