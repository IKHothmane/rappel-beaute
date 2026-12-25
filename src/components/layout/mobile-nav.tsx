"use client";

import { useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  CalendarDays,
  CalendarPlus,
  CircleUserRound,
  House,
  Lock,
  LayoutGrid,
  Plus,
  Users,
  Wallet,
} from "lucide-react";
import { canAccessNav, useCurrentUser } from "@/components/auth/session-provider";
import { canWriteFeatureLimited } from "@/lib/rbac";
import { usePlanFeatures } from "@/components/subscriptions/plan-features-provider";
import { Drawer } from "@/components/ui/drawer";
import { cn } from "@/lib/utils";

const items = [
  { label: "Accueil", href: "/dashboard/", icon: House, match: "/dashboard", key: "dashboard" },
  { label: "Agenda", href: "/agenda/", icon: CalendarDays, match: "/agenda", key: "agenda" },
  { label: "Clientes", href: "/customers/", icon: Users, match: "/customers", key: "customers" },
  { label: "Menu", href: "/more/", icon: LayoutGrid, match: "/more", key: "dashboard" },
] as const;

const createActions = [
  { href: "/agenda/?action=new", label: "Nouveau rendez-vous", icon: CalendarPlus, key: "agenda" },
  { href: "/customers/?action=new", label: "Nouvelle cliente", icon: CircleUserRound, key: "customers" },
  { href: "/cash-register/", label: "Caisse et encaissement", icon: Wallet, key: "cash-register" },
] as const;

function normalize(pathname: string) {
  return pathname.replace(/^\/domains\/app/, "") || "/";
}

export function MobileNav() {
  const pathname = usePathname();
  const path = normalize(pathname);
  const user = useCurrentUser();
  const { isNavBlocked } = usePlanFeatures();
  const [sheetOpen, setSheetOpen] = useState(false);
  const visible = items.filter((item) => canAccessNav(user.role, item.key));
  const left = visible.filter((item) => item.match === "/dashboard" || item.match === "/agenda");
  const right = visible.filter((item) => item.match === "/customers" || item.match === "/more");
  const actions = createActions.filter((action) => canWriteFeatureLimited(user.role, action.key));

  return (
    <>
      <nav aria-label="Navigation principale" className="rb-glass-dock lg:hidden">
        <div className="rb-glass-dock-inner">
          {left.map((item) => (
            <NavItem key={item.href} item={item} path={path} blocked={isNavBlocked(item.key)} />
          ))}

          {actions.length > 0 ? <div className="rb-dock-action">
            <button
              type="button"
              aria-label="Actions rapides"
              onClick={() => setSheetOpen(true)}
              className="rb-dock-plus"
            >
              <Plus size={28} strokeWidth={1.8} />
            </button>
          </div> : null}

          {right.map((item) => (
            <NavItem key={item.href} item={item} path={path} blocked={isNavBlocked(item.key)} />
          ))}
        </div>
      </nav>

      <Drawer
        open={sheetOpen}
        onClose={() => setSheetOpen(false)}
        title="Actions rapides"
        side="bottom"
        className="lg:hidden"
      >
        <div className="grid gap-1 pb-[env(safe-area-inset-bottom)]">
          {actions.map((action) => isNavBlocked(action.key) ? (
            <span
              key={action.href}
              aria-disabled="true"
              className="flex cursor-not-allowed items-center gap-3 rounded-xl px-3 py-3 text-sm font-semibold text-ink/35"
            >
              <span className="flex h-10 w-10 items-center justify-center rounded-lg bg-[#FBF4F6]">
                <action.icon size={18} />
              </span>
              {action.label}
              <Lock size={14} className="ml-auto" aria-label="Verrouillé" />
            </span>
          ) : (
            <a
              key={action.href}
              href={action.href}
              onClick={() => setSheetOpen(false)}
              className="flex items-center gap-3 rounded-xl px-3 py-3 text-sm font-semibold text-ink hover:bg-[#FBF4F6]"
            >
              <span className="flex h-10 w-10 items-center justify-center rounded-lg bg-[#FFF1F6] text-primary">
                <action.icon size={18} />
              </span>
              {action.label}
            </a>
          ))}
        </div>
      </Drawer>
    </>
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
