"use client";

import { Bell, CheckCheck } from "lucide-react";
import { iconTone, typeIcon } from "@/components/notifications/notifications-helpers";
import { cn } from "@/lib/utils";
import { formatRelativeTime } from "@/modules/notifications/service";
import type { NotificationItem } from "@/types/notifications";

export type NotificationLoadStatus = "loading" | "ready" | "failed";

type NotificationSheetProps = {
  items: NotificationItem[];
  unreadCount: number;
  status: NotificationLoadStatus;
  onOpen: (item: NotificationItem) => void;
  onReadAll: () => void;
  onRetry: () => void;
  onViewAll: () => void;
};

/** Contenu du volet de la cloche sur mobile (le bureau garde son menu déroulant). */
export function NotificationSheet({ items, unreadCount, status, onOpen, onReadAll, onRetry, onViewAll }: NotificationSheetProps) {
  return (
    <div className="flex flex-col gap-2 text-[#321d29]">
      {status !== "failed" && (status === "loading" || items.length > 0 || unreadCount > 0) && (
        <div className="flex min-h-11 items-center justify-between gap-2">
          <p className="text-sm font-semibold text-[#725d68]" aria-live="polite">
            {status === "loading"
              ? "Chargement…"
              : unreadCount > 0
                ? `${unreadCount} non lue${unreadCount > 1 ? "s" : ""}`
                : "Tout est lu"}
          </p>
          {unreadCount > 0 && (
            <button type="button" onClick={onReadAll} className={cn(soft, "shrink-0 px-3")}>
              <CheckCheck size={16} aria-hidden />
              Tout lire
            </button>
          )}
        </div>
      )}

      {items.length ? (
        <ul className="flex flex-col gap-2">
          {items.map((item) => {
            const Icon = typeIcon(item.type);
            return (
              <li key={item.id}>
                <button
                  type="button"
                  onClick={() => onOpen(item)}
                  className={cn(
                    "flex w-full items-start gap-3 rounded-2xl border p-3 text-left [overflow-wrap:anywhere]",
                    item.readAt ? "border-[#efdee6] bg-white" : "border-[#d99ab3] bg-[#fff5f9]",
                  )}
                >
                  <span className={cn("grid h-11 w-11 shrink-0 place-items-center rounded-full", iconTone(item.severity))}>
                    <Icon className="h-5 w-5" aria-hidden />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-start justify-between gap-2">
                      <strong className="min-w-0 text-sm leading-snug">{item.title}</strong>
                      {!item.readAt && (
                        <span className="mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full bg-[#a9004e]">
                          <span className="sr-only">Non lue</span>
                        </span>
                      )}
                    </span>
                    <span className="mt-0.5 line-clamp-2 block text-[13px] text-[#725d68]">{item.message}</span>
                    <span className="mt-1 block text-[11px] font-medium text-[#8a7482]">
                      {formatRelativeTime(item.createdAt)}
                    </span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      ) : status === "failed" ? (
        <div role="alert" className="rounded-2xl border border-[#efdee6] p-5 text-center text-sm">
          <p>Impossible de charger les notifications.</p>
          <button type="button" onClick={onRetry} className={cn(soft, "mt-3 px-4")}>
            Réessayer
          </button>
        </div>
      ) : status === "ready" ? (
        <div className="flex flex-col items-center gap-2 rounded-2xl border border-dashed border-[#efd7e2] px-4 py-8 text-center">
          <Bell size={24} className="text-[#a9004e]" aria-hidden />
          <p className="text-sm font-semibold">Aucune notification pour le moment.</p>
        </div>
      ) : null}

      <button type="button" onClick={onViewAll} className="rb-btn-accent min-h-11 w-full rounded-xl bg-[#641331] text-sm font-semibold text-white">
        Voir toutes les notifications
      </button>
    </div>
  );
}

const soft = "inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl bg-[#f8ebf1] text-[13px] font-semibold text-[#641331]";
