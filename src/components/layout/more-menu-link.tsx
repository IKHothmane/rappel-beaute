"use client";

import Link from "next/link";
import { ChevronRight, Lock, CalendarDays, Users, Scissors, Box, Layers, Package, Truck, ShoppingBag, Wallet, Receipt, CreditCard, Banknote, MessageCircle, Gift, Megaphone, Star, BarChart3, Bell, LifeBuoy, Settings, UserCog, ClipboardList, UserRound, ShieldCheck, Globe, Bot, RotateCw, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { pathnameToNavKey } from "@/lib/subscriptions/nav-features";
import { usePlanFeatures } from "@/components/subscriptions/plan-features-provider";

const ICONS: Record<string, LucideIcon> = {
  agenda: CalendarDays, customers: Users, services: Scissors, staff: Users, "salon-3d": Box,
  resources: Layers, inventory: Package, products: Package, suppliers: Truck, purchases: ShoppingBag,
  "cash-register": Wallet, expenses: Receipt, payments: CreditCard, commissions: Banknote,
  "post-visit": MessageCircle, loyalty: Gift, promotions: Megaphone, reviews: Star,
  "messages-whatsapp": MessageCircle, marketing: Megaphone, reactivation: RotateCw, "gift-cards": Gift,
  analytics: BarChart3, ai: Bot, notifications: Bell, support: LifeBuoy, settings: Settings, "settings/subscription": CreditCard,
  "settings/users": UserCog, onboarding: ClipboardList, profile: UserRound, security: ShieldCheck, book: Globe,
};

/**
 * Entrée de la page « Menu ». Comme dans la barre latérale, un module absent
 * du forfait reste navigable (la page affiche l'invitation à changer de
 * forfait) mais est signalé par un cadenas.
 */
export function MoreMenuLink({
  href,
  label,
  planKey,
}: {
  href: string;
  label: string;
  planKey?: string;
}) {
  const { isNavEnabled, isNavBlocked, loading } = usePlanFeatures();
  const navKey = pathnameToNavKey(href);
  const Icon = ICONS[href.replace(/^\//, "").replace(/\/$/, "")] ?? ICONS[href.split("/")[1]] ?? Layers;
  const locked = Boolean(planKey) && !loading && !isNavEnabled(planKey as string);

  if (navKey && isNavBlocked(navKey)) {
    return (
      <span
        aria-disabled="true"
        className="rb-menu-tile cursor-not-allowed"
      >
        <span className="rb-menu-icon"><Icon size={18} aria-hidden /></span>
        <span className="flex-1">{label}</span>
        <Lock size={14} className="shrink-0 text-ink/30" aria-label="Verrouillé" />
      </span>
    );
  }

  return (
    <Link
      href={href}
      className={cn(
        "rb-menu-tile hover:bg-[#FBF4F6]",
        locked && "text-ink/45",
      )}
    >
      <span className="rb-menu-icon"><Icon size={18} aria-hidden /></span>
        <span className="flex-1">{label}</span>
      {locked ? (
        <Lock size={14} className="shrink-0 text-ink/30" aria-label="Forfait supérieur requis" />
      ) : <ChevronRight size={17} className="rb-menu-chevron shrink-0 text-ink/60" aria-hidden />}
    </Link>
  );
}
