"use client";

import { useRouter } from "next/navigation";
import { createPortal } from "react-dom";
import { Bell } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Drawer } from "@/components/ui/drawer";
import { useToast } from "@/components/ui/toast";
import { NotificationSheet, type NotificationLoadStatus } from "@/components/notifications/notification-sheet";
import { NotificationPreviewList } from "@/components/notifications/notifications-page";
import {
  getUnreadCount,
  listNotifications,
  markAllNotificationsRead,
  markNotificationRead,
} from "@/modules/notifications/service";
import type { NotificationItem } from "@/types/notifications";

export function NotificationBell() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [unreadCount, setUnreadCount] = useState(0);
  const [preview, setPreview] = useState<NotificationItem[]>([]);
  const [status, setStatus] = useState<NotificationLoadStatus>("loading");
  const panelRef = useRef<HTMLDivElement>(null);
  const { toast } = useToast();

  const refresh = useCallback(async () => {
    try {
      const [count, list] = await Promise.all([
        getUnreadCount(),
        listNotifications({ limit: 6, category: "all" }),
      ]);
      setUnreadCount(count);
      setPreview(list.data);
      setStatus("ready");
    } catch {
      /* silencieux dans le header ; le volet mobile le dit s'il n'a jamais rien reçu */
      setStatus((current) => (current === "ready" ? current : "failed"));
    }
  }, []);

  useEffect(() => {
    refresh();
    const tick = () => {
      if (document.visibilityState !== "visible") return;
      void refresh();
    };
    const id = window.setInterval(tick, 60_000);
    document.addEventListener("visibilitychange", tick);
    return () => {
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [refresh]);

  useEffect(() => {
    if (!open) return;
    function onDocClick(e: MouseEvent) {
      if (panelRef.current && !panelRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, [open]);

  useEffect(() => {
    const media = window.matchMedia("(max-width: 1023px)");
    const close = () => { setOpen(false); setMobileOpen(false); };
    media.addEventListener("change", close);
    return () => media.removeEventListener("change", close);
  }, []);

  async function handleOpen(item: NotificationItem) {
    if (!item.readAt) {
      try {
        await markNotificationRead(item.id);
        setUnreadCount((c) => Math.max(0, c - 1));
        setPreview((items) => items.map((n) => n.id === item.id ? { ...n, readAt: new Date().toISOString() } : n));
      } catch { /* navigation remains available */ }
    }
    setOpen(false);
    setMobileOpen(false);
    if (item.href) router.push(item.href);
    else router.push("/notifications/");
  }

  async function readAll() {
    try {
      await markAllNotificationsRead();
      setUnreadCount(0);
      const readAt = new Date().toISOString();
      setPreview((items) => items.map((n) => (n.readAt ? n : { ...n, readAt })));
    } catch {
      toast("Impossible de marquer les notifications comme lues.", "error");
    }
  }

  function openPanel() {
    if (window.matchMedia("(max-width: 1023px)").matches) {
      setMobileOpen(true);
    } else {
      setOpen((v) => !v);
    }
    refresh();
  }

  return (
    <>
      <div className="relative" ref={panelRef}>
        <button
          type="button"
          className="relative rounded-xl p-2.5 text-ink/50 transition hover:bg-[#FBF4F6] hover:text-ink"
          aria-label="Notifications"
          onClick={openPanel}
        >
          <Bell size={20} />
          {unreadCount > 0 ? (
            <span className="absolute right-1 top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[10px] font-semibold text-white ring-2 ring-white">
              {unreadCount > 99 ? "99+" : unreadCount}
            </span>
          ) : null}
        </button>

        {open ? (
          <div className="absolute right-0 top-full z-50 mt-2 hidden w-80 overflow-hidden rounded-xl border border-line bg-white shadow-soft lg:block">
            <NotificationPreviewList
              items={preview}
              unreadCount={unreadCount}
              onOpen={handleOpen}
              onViewAll={() => {
                setOpen(false);
                router.push("/notifications/");
              }}
            />
          </div>
        ) : null}
      </div>

      {mobileOpen && typeof document !== "undefined" ? createPortal(
      <div className="fixed inset-0 z-[100] lg:hidden">
      <Drawer
        open={mobileOpen}
        onClose={() => setMobileOpen(false)}
        title="Notifications"
        side="bottom"
        className="rb-notification-drawer lg:hidden"
      >
        <NotificationSheet
          items={preview}
          unreadCount={unreadCount}
          status={status}
          onOpen={handleOpen}
          onReadAll={() => void readAll()}
          onRetry={() => {
            setStatus("loading");
            void refresh();
          }}
          onViewAll={() => {
            setMobileOpen(false);
            router.push("/notifications/");
          }}
        />
      </Drawer>
      </div>, document.body) : null}
    </>
  );
}
