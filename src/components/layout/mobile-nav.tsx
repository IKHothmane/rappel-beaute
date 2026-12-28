"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  CalendarDays,
  LayoutDashboard,
  Lock,
  Menu,
  Users,
} from "lucide-react";
import { canAccessNav, useCurrentUser } from "@/components/auth/session-provider";
import { usePlanFeatures } from "@/components/subscriptions/plan-features-provider";
import { cn } from "@/lib/utils";

const items = [
  { label: "Accueil", href: "/dashboard/", icon: LayoutDashboard, match: "/dashboard", key: "dashboard" },
  { label: "Agenda", href: "/agenda/", icon: CalendarDays, match: "/agenda", key: "agenda" },
  { label: "Clientes", href: "/customers/", icon: Users, match: "/customers", key: "customers" },
  { label: "Menu", href: "/more/", icon: Menu, match: "/more", key: "dashboard" },
] as const;

function normalize(pathname: string) {
  return pathname.replace(/^\/domains\/app/, "") || "/";
}

export function MobileNav() {
  const pathname = usePathname();
  const path = normalize(pathname);
  const user = useCurrentUser();
  const { isNavBlocked } = usePlanFeatures();
  const visible = items.filter((item) => canAccessNav(user.role, item.key));
  return (
    <nav aria-label="Navigation principale" className="rb-glass-dock lg:hidden">
      <div className="rb-glass-dock-inner rb-glass-dock-four">
        {visible.map(item => <NavItem key={item.href} item={item} path={path} blocked={isNavBlocked(item.key)} />)}
      </div>
    </nav>
  );
}

function NavItem({
  item,
  path,
  blocked,
}: {
  item: (typeof items)[number];
  path: string;
  blocked: boolean;
}) {
  const Icon = item.icon;
  if (blocked) {
    return (
      <span
        aria-disabled="true"
        className="rb-dock-link relative cursor-not-allowed text-ink/50"
      >
        <Icon size={22} strokeWidth={1.8} />
        <Lock size={11} className="absolute right-2 top-1" aria-label="Verrouillé" />
        <span className="text-[11px] font-medium">{item.label}</span>
      </span>
    );
  }
  const active =
    item.match === "/dashboard"
      ? path === "/" || path.startsWith("/dashboard")
      : item.match === "/more"
        ? !["/dashboard", "/agenda", "/customers"].some((prefix) => path.startsWith(prefix)) && path !== "/"
        : path.startsWith(item.match);

  return (
    <Link
      href={item.href}
      aria-current={active ? "page" : undefined}
      className={cn("rb-dock-link", active && "rb-dock-link-active")}
    >
      <Icon size={22} strokeWidth={active ? 2.4 : 1.8} />
      <span className="text-[11px] font-medium">{item.label}</span>
    </Link>
  );
}
