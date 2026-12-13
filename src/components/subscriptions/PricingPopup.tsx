"use client";

import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { ArrowRight, CalendarDays, Check, Crown } from "lucide-react";
import { Modal } from "@/components/ui/modal";
import { usePlanFeatures } from "@/components/subscriptions/plan-features-provider";
import { pathnameToNavKey } from "@/lib/subscriptions/nav-features";
import { formatPrice, PLAN_HIGHLIGHTS, PUBLIC_OFFER, SITE } from "@/lib/site";
import { cn } from "@/lib/utils";

/** Pages ouvertes qui proposent les tarifs à un compte limité. */
const PRICING_PAGES = new Set(["dashboard", "settings", "support"]);

/** Compte suspendu, essai ou abonnement terminé : tarifs en popup à l'arrivée sur chaque page accessible. */
export function PricingPopup() {
  const pathname = usePathname();
  const { inactive } = usePlanFeatures();
  const [open, setOpen] = useState(false);
  const show = inactive && PRICING_PAGES.has(pathnameToNavKey(pathname) ?? "");

  useEffect(() => {
    setOpen(show);
  }, [show, pathname]);

  const annualEquivalent = PUBLIC_OFFER.monthlyPrice * 12;
  const discount = Math.round((PUBLIC_OFFER.annualSavings / annualEquivalent) * 100);
  const whatsappHref = (annual: boolean) =>
    `https://wa.me/${SITE.phoneInternational.replace("+", "")}?text=${encodeURIComponent(
      `Bonjour, je souhaite activer la formule ${annual ? "annuelle" : "mensuelle"} Rappel Beauty.`,
    )}`;

  return (
    <Modal open={open && show} onClose={() => setOpen(false)} title="Nos formules tarifaires" className="sm:max-w-3xl">
      <p className="text-sm text-ink/60">Activez votre abonnement pour retrouver tous les modules.</p>
      <div className="mt-6 grid gap-7 sm:grid-cols-2 sm:gap-5">
        {[false, true].map((annual) => (
          <article
            key={annual ? "annual" : "monthly"}
            className={cn(
              "relative flex flex-col rounded-[22px] border p-6 shadow-soft",
              annual ? "border-[#f45396] bg-gradient-to-br from-white to-[#FFF5F8]" : "border-[#FBDCE8] bg-white",
            )}
          >
            {annual ? (
              <>
                <span className="absolute left-1/2 top-0 z-10 inline-flex -translate-x-1/2 -translate-y-1/2 items-center gap-2 whitespace-nowrap rounded-full bg-gradient-to-r from-[#a8004d] to-primary px-4 py-1 text-xs font-bold text-white">
                  <Crown size={15} className="text-[#ffe071]" aria-hidden />
                  Le plus avantageux
                </span>
                <span className="absolute right-0 top-0 grid h-12 w-12 place-items-center rounded-bl-[30px] rounded-tr-[21px] bg-gradient-to-br from-[#fb68a5] to-[#ca0056] text-white">
                  <Crown size={19} aria-hidden />
                </span>
              </>
            ) : null}
            <div className="flex items-center gap-3 pr-6">
              <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-[#FBDCE8] text-primary">
                <CalendarDays size={17} aria-hidden />
              </span>
              <div>
                <h3 className="font-display text-lg font-medium">Formule {annual ? "Annuelle" : "Mensuelle"}</h3>
                <p className="text-xs text-ink/55">
                  {annual
                    ? `Économisez ${formatPrice(PUBLIC_OFFER.annualSavings)} DH par an`
                    : `Environ ${PUBLIC_OFFER.monthlyDailyPrice} DH par jour, le prix d’un café.`}
                </p>
              </div>
            </div>
            <p className="mt-5 flex flex-wrap items-baseline gap-1.5">
              <strong className={cn("whitespace-nowrap text-3xl font-extrabold tracking-tight", annual && "text-primary")}>
                {formatPrice(annual ? PUBLIC_OFFER.annualPrice : PUBLIC_OFFER.monthlyPrice)}{" "}
                <span className="text-lg">DH</span>
              </strong>
              <span className="text-sm font-semibold">/ {annual ? "an" : "mois"}</span>
              {annual ? (
                <span className="ml-auto inline-flex items-center gap-2 text-xs">
                  <s className="text-ink/45">{formatPrice(annualEquivalent)} DH</s>
                  <b className="rounded-md bg-[#e0005c] px-2 py-1 text-white">−{discount} %</b>
                </span>
              ) : null}
            </p>
            <ul className="my-5 grid gap-1.5 text-sm">
              {PLAN_HIGHLIGHTS.map((text) => (
                <li key={text} className="flex items-start gap-2.5">
                  <Check size={17} strokeWidth={3} className="mt-0.5 shrink-0 text-primary" aria-hidden />
                  {text}
                </li>
              ))}
            </ul>
            <a
              href={whatsappHref(annual)}
              target="_blank"
              rel="noopener noreferrer"
              className={cn(
                "mt-auto flex min-h-11 items-center justify-center gap-2 rounded-xl border border-primary px-4 text-sm font-semibold transition",
                annual ? "bg-primary text-white hover:bg-primary-dark" : "text-primary hover:bg-[#FBDCE8]",
              )}
            >
              {annual ? "Choisir la formule annuelle" : "Choisir la formule mensuelle"}
              <ArrowRight size={16} aria-hidden />
            </a>
          </article>
        ))}
      </div>
      <p className="mt-5 text-center text-xs text-ink/50">
        {SITE.phone} · {SITE.email}
      </p>
    </Modal>
  );
}
