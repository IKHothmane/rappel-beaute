import Link from "next/link";
import { SiteFooter } from "@/components/www/SiteFooter";
import { SiteHeader } from "@/components/www/SiteHeader";
import "./(marketing)/vitrine.css";

// Rendue hors du layout vitrine : elle reprend son enveloppe pour avoir les mêmes styles.
export default function NotFound() {
  return (
    <div className="marketing-site">
      <a href="#main-content" className="vt-skip-link">
        Aller au contenu principal
      </a>
      <SiteHeader />
      <main id="main-content" tabIndex={-1}>
        <div className="container-rb py-24">
          <p className="eyebrow">Page introuvable</p>
          <h1 className="mt-3 font-display text-4xl font-semibold">Page introuvable.</h1>
          <p className="mt-3 max-w-md text-ink/65">
            Cette adresse n’existe pas sur la vitrine Rappel Beauty.
          </p>
          <Link href="/" className="btn-primary mt-8 inline-flex">
            Retour à l’accueil
          </Link>
        </div>
      </main>
      <SiteFooter />
    </div>
  );
}
