"use client";

import { ExternalLink, Star } from "lucide-react";
import { googleReviewLink } from "@/lib/mobile-dashboard";
import type { ReviewSettings } from "@/types/review";

/** Mobile-only entry point. This does not connect or modify any Google account. */
export function GoogleReviewSettings({settings}:{settings:ReviewSettings}) {
  const savedLink = settings.googleReviewUrl ? googleReviewLink(settings.googleReviewUrl) : null;
  return (
    <section id="avis-google" className="scroll-mt-24 rounded-2xl border border-[#EADCE3] bg-white p-4 lg:hidden" aria-labelledby="avis-google-title">
      <div className="flex items-center gap-3">
        <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-[#FAEDF3] text-[#B60050]"><Star size={22} aria-hidden/></span>
        <div className="min-w-0"><h2 id="avis-google-title" className="text-lg font-bold text-[#30202C]">Avis Google</h2><p className="text-xs text-[#725D69]">Retrouvez directement votre fiche d’établissement.</p></div>
      </div>
      <div className="mt-4 grid gap-3">
        <a href="https://business.google.com/" target="_blank" rel="noopener noreferrer" className="rb-btn-accent flex min-h-11 items-center justify-center gap-2 rounded-xl bg-[#B60050] px-3 py-3 text-sm font-semibold text-white">Gérer ma fiche Google <ExternalLink size={16} aria-hidden/></a>
        {savedLink ? <a href={savedLink} target="_blank" rel="noopener noreferrer" className="flex min-h-11 items-center justify-center gap-2 rounded-xl border border-[#EADCE3] px-3 py-3 text-sm font-semibold text-[#A40E49]">Ouvrir mon lien d’avis <ExternalLink size={15} aria-hidden/></a>:null}
        <p className="text-xs leading-5 text-[#725D69]">Consultez et répondez aux avis sur Google depuis votre fiche. Les avis Rappel Beauty ci-dessous sont distincts des avis Google.</p>
      </div>
    </section>
  );
}
