"use client";

import Link from "next/link";
import { LifeBuoy, Send } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useCurrentUser } from "@/components/auth/session-provider";
import { Drawer } from "@/components/ui/drawer";
import { canReadFeature, canWriteFeatureLimited } from "@/lib/rbac";
import {
  createSupportTicket,
  getSupportTicket,
  listSupportTickets,
  replySupportTicket,
  SUPPORT_STATUS_LABEL,
  type SupportMessageItem,
  type SupportTicketListItem,
} from "@/modules/support/service";

const POLL_MS = 10_000;

/** Sujet du ticket créé par le premier message du chat. */
function subjectFrom(message: string): string {
  const oneLine = message.replace(/\s+/g, " ").trim();
  return oneLine.length > 70 ? `${oneLine.slice(0, 67)}…` : oneLine;
}

function formatTime(iso: string): string {
  return new Date(iso).toLocaleString("fr-FR", {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/**
 * Conversation avec l'équipe Rappel Beauty, adossée aux tickets de support :
 * le chat reprend le dernier ticket non clôturé de l'institut, ou en crée un au premier message.
 * Les réponses de l'admin arrivent par le même fil (interrogation périodique tant que le chat est ouvert).
 */
function SupportChatPanel({ onNavigate }: { onNavigate: () => void }) {
  const user = useCurrentUser();
  const canWrite = canWriteFeatureLimited(user.role, "support");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [ticket, setTicket] = useState<SupportTicketListItem | null>(null);
  const [messages, setMessages] = useState<SupportMessageItem[]>([]);
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);
  const ticketIdRef = useRef<string | null>(null);

  const loadTicket = useCallback(async (id: string) => {
    const res = await getSupportTicket(id);
    ticketIdRef.current = res.ticket.id;
    setTicket(res.ticket);
    setMessages(res.messages);
  }, []);

  const loadInitial = useCallback(async () => {
    try {
      const { items } = await listSupportTickets();
      // La liste arrive triée par activité récente : le premier ticket non clôturé est la conversation en cours.
      const active = items.find((t) => t.status !== "CLOSED");
      if (active) await loadTicket(active.id);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Impossible de charger le chat.");
    } finally {
      setLoading(false);
    }
  }, [loadTicket]);

  useEffect(() => {
    void loadInitial();
  }, [loadInitial]);

  useEffect(() => {
    const id = window.setInterval(() => {
      const current = ticketIdRef.current;
      if (!current || document.visibilityState !== "visible") return;
      void loadTicket(current).catch(() => undefined);
    }, POLL_MS);
    return () => window.clearInterval(id);
  }, [loadTicket]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "end" });
  }, [messages.length]);

  async function send() {
    const body = text.trim();
    if (!body || sending) return;
    setSending(true);
    setError(null);
    try {
      if (ticketIdRef.current) {
        await replySupportTicket(ticketIdRef.current, body);
        await loadTicket(ticketIdRef.current);
      } else {
        const created = await createSupportTicket({
          subject: subjectFrom(body),
          category: "OTHER",
          message: body,
        });
        await loadTicket(created.ticket.id);
      }
      setText("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Envoi impossible.");
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-center justify-between gap-2 border-b border-line bg-[#FBF4F6] px-4 py-3">
        <div className="min-w-0">
          <p className="text-sm font-semibold text-ink">Support Rappel Beauty</p>
          <p className="truncate text-xs text-ink/50">
            {ticket
              ? `Demande n°${ticket.ticketNumber ?? ""} · ${SUPPORT_STATUS_LABEL[ticket.status]}`
              : "Écrivez-nous, l'équipe vous répond ici."}
          </p>
        </div>
        <Link
          href="/support/"
          onClick={onNavigate}
          className="shrink-0 text-xs font-medium text-primary hover:underline"
        >
          Mes demandes
        </Link>
      </div>

      <div className="min-h-0 flex-1 space-y-2 overflow-y-auto px-4 py-3" aria-live="polite">
        {loading ? (
          <p className="py-8 text-center text-sm text-ink/45">Chargement…</p>
        ) : messages.length === 0 ? (
          <p className="rounded-xl bg-[#FBF4F6] px-4 py-3 text-sm text-ink/70">
            Bonjour ! Une question, un souci ? Décrivez-le ci-dessous, un administrateur vous répondra dans
            cette conversation.
          </p>
        ) : (
          messages.map((m) => {
            const mine = m.senderType === "INSTITUT";
            return (
              <div key={m.id} className={`flex ${mine ? "justify-end" : "justify-start"}`}>
                <div
                  className={`max-w-[85%] rounded-2xl px-3.5 py-2 text-sm ${
                    mine ? "rounded-br-md bg-primary text-white" : "rounded-bl-md bg-[#F3E6EC] text-ink"
                  }`}
                >
                  {!mine ? <p className="mb-0.5 text-[11px] font-semibold opacity-70">Support</p> : null}
                  <p className="whitespace-pre-wrap break-words">{m.message}</p>
                  <p className={`mt-1 text-[10px] ${mine ? "text-white/70" : "text-ink/40"}`}>
                    {formatTime(m.createdAt)}
                  </p>
                </div>
              </div>
            );
          })
        )}
        <div ref={endRef} />
      </div>

      {error ? <p className="px-4 pb-1 text-xs text-red-600">{error}</p> : null}

      {!canWrite ? (
        <p className="border-t border-line px-4 py-3 text-center text-xs text-ink/50">
          Votre rôle ne permet pas d&apos;écrire au support.
        </p>
      ) : (
        <form
          className="flex items-end gap-2 border-t border-line p-3"
          onSubmit={(e) => {
            e.preventDefault();
            void send();
          }}
        >
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                void send();
              }
            }}
            rows={2}
            maxLength={5000}
            placeholder="Écrire un message…"
            aria-label="Message au support"
            className="input min-h-[44px] flex-1 resize-none"
          />
          <button
            type="submit"
            disabled={sending || !text.trim()}
            className="btn-primary h-11 shrink-0 px-3 disabled:opacity-50"
            aria-label="Envoyer"
          >
            <Send size={16} />
          </button>
        </form>
      )}
    </div>
  );
}

export function SupportChatButton() {
  const user = useCurrentUser();
  const [open, setOpen] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const wrapperRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    function onDocClick(e: MouseEvent) {
      if (wrapperRef.current && !wrapperRef.current.contains(e.target as Node)) setOpen(false);
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    document.addEventListener("mousedown", onDocClick);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDocClick);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  if (!canReadFeature(user.role, "support")) return null;

  function toggle() {
    if (window.matchMedia("(max-width: 767px)").matches) setMobileOpen(true);
    else setOpen((v) => !v);
  }

  return (
    <>
      <div className="relative" ref={wrapperRef}>
        <button
          type="button"
          onClick={toggle}
          aria-expanded={open}
          aria-label="Support : discuter avec l'administrateur"
          className="flex items-center gap-1.5 rounded-xl px-2.5 py-2 text-sm font-medium text-ink/60 transition hover:bg-[#FBF4F6] hover:text-ink"
        >
          <LifeBuoy size={20} />
          <span className="hidden sm:inline">Support</span>
        </button>

        {open ? (
          <div className="absolute right-0 top-full z-50 mt-2 hidden h-[520px] max-h-[calc(100vh-110px)] w-[380px] overflow-hidden rounded-xl border border-line bg-white shadow-soft md:block">
            <SupportChatPanel onNavigate={() => setOpen(false)} />
          </div>
        ) : null}
      </div>

      <Drawer
        open={mobileOpen}
        onClose={() => setMobileOpen(false)}
        title="Support"
        side="bottom"
        className="md:hidden"
      >
        {mobileOpen ? (
          <div className="h-[70vh]">
            <SupportChatPanel onNavigate={() => setMobileOpen(false)} />
          </div>
        ) : null}
      </Drawer>
    </>
  );
}
