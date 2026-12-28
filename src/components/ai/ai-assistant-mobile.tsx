"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { ArrowUp, Plus, Sparkles, Zap } from "lucide-react";
import { FAST_PROMPTS, QUICK_PROMPTS, type ChatLine } from "@/components/ai/ai-assistant-shared";
import type { AIUsageSnapshot } from "@/types/ai";
import { cn } from "@/lib/utils";

type AiAssistantMobileProps = {
  firstName: string;
  orgName: string;
  usage: AIUsageSnapshot | null;
  quotaBlocked: boolean;
  lines: ChatLine[];
  analyzing: boolean;
  loading: boolean;
  message: string;
  onMessageChange: (value: string) => void;
  onSend: (text?: string) => void;
  onNewChat: () => void;
};

export function AiAssistantMobile(props: AiAssistantMobileProps) {
  const { firstName, orgName, usage, quotaBlocked, lines, analyzing, loading, message, onMessageChange, onSend, onNewChat } = props;

  const [quickOpen, setQuickOpen] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);
  const busy = quotaBlocked || loading;
  const exhausted = !quotaBlocked && usage?.remainingMessages === 0;

  useEffect(() => {
    if (lines.length) endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [lines.length, analyzing]);

  function ask(prompt: string) {
    setQuickOpen(false);
    onSend(prompt);
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    onSend();
  }

  return (
    <div className="rb-mobile-module flex flex-col gap-3 px-3 pb-32 pt-3 text-[#321d29] sm:px-4 lg:hidden">
      <header className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h1 className="font-semibold">Assistant IA</h1>
          <p className="mt-1 text-sm text-[#725d68] [overflow-wrap:anywhere]">{orgName || "Votre institut"}</p>
        </div>
        <button type="button" onClick={onNewChat} disabled={busy} className={cn(action, "rb-btn-accent flex-none px-3 disabled:opacity-50")}>
          <Plus size={16} aria-hidden />
          Nouveau<span className="sr-only"> : nouvelle conversation</span>
        </button>
      </header>

      {quotaBlocked ? (
        <div className="rounded-2xl border border-[#efdee6] bg-white p-3 text-sm">
          <p>L’assistant n’est pas inclus dans le forfait STARTER. Passez à Institut ou Premium.</p>
          <Link href="/settings/#abonnement" className={cn(action, "mt-2 w-full")}>
            Voir l’abonnement
          </Link>
        </div>
      ) : (
        <section className="rounded-[22px] bg-gradient-to-br from-[#4b0e2a] via-[#681537] to-[#86244c] p-3 text-white shadow-md">
          <dl className="grid grid-cols-2 gap-1 text-center">
            <div className="flex min-w-0 flex-col-reverse rounded-xl bg-white/10 py-2">
              <dt className="text-[11px] font-medium">Messages ce mois</dt>
              <dd className="text-xl font-bold tabular-nums">{usage ? usage.messageCount : "—"}</dd>
            </div>
            <div className="flex min-w-0 flex-col-reverse rounded-xl bg-white/10 py-2">
              <dt className="text-[11px] font-medium">Messages restants</dt>
              <dd className="text-xl font-bold tabular-nums">{usage ? (usage.remainingMessages ?? "Illimité") : "—"}</dd>
            </div>
          </dl>
        </section>
      )}

      {exhausted && (
        <p role="status" className="rounded-2xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
          Quota IA mensuel atteint.
        </p>
      )}

      {lines.length === 0 && !analyzing ? (
        <section className="space-y-2">
          <p className="rounded-2xl bg-white p-4 text-sm shadow-sm">
            Bonjour {firstName} ! Comment puis-je vous aider aujourd’hui ?
          </p>
          <div className="grid grid-cols-2 gap-2">
            {QUICK_PROMPTS.map((item) => (
              <button
                key={item.label}
                type="button"
                disabled={busy}
                onClick={() => ask(item.prompt)}
                className="flex min-h-[72px] flex-col items-start justify-center gap-1 rounded-2xl border border-[#efdee6] bg-white p-3 text-left text-[13px] font-semibold shadow-sm disabled:opacity-50"
              >
                <item.icon size={18} className="text-[#981C52]" aria-hidden />
                {item.label}
              </button>
            ))}
          </div>
        </section>
      ) : (
        <section className="flex flex-col gap-3" aria-live="polite">
          {lines.map((line, i) =>
            line.role === "user" ? (
              <div key={i} className="ml-auto flex max-w-[85%] flex-col items-end gap-1">
                <p className="whitespace-pre-wrap rounded-2xl rounded-tr-sm bg-[#641331] px-4 py-2.5 text-sm font-medium text-white [overflow-wrap:anywhere]">
                  {line.content}
                </p>
                <p className="pr-1 text-[11px] text-[#725d68]">
                  {firstName} {line.at ? `· ${line.at}` : ""}
                </p>
              </div>
            ) : (
              <article key={i} className="rounded-2xl rounded-tl-sm border border-[#efdee6] bg-white p-3 shadow-sm">
                <p className="mb-1 flex items-center gap-1.5 text-[11px] font-bold text-[#981C52]">
                  <Sparkles size={12} aria-hidden />
                  Copilote
                  {line.at ? <span className="font-normal text-[#725d68]">{line.at}</span> : null}
                </p>
                <p className="whitespace-pre-wrap text-sm leading-relaxed [overflow-wrap:anywhere]">{line.content}</p>
                {line.fallback ? (
                  <p className="mt-2 text-[11px] text-amber-800">Réponse de secours : service IA indisponible.</p>
                ) : null}
                {line.sources?.some((s) => s.ok) ? (
                  <p className="mt-2 text-[11px] text-[#725d68]">
                    Sources : {line.sources.filter((s) => s.ok).map((s) => s.label).join(" · ")}
                  </p>
                ) : null}
              </article>
            ),
          )}
          {analyzing ? (
            <p role="status" className="rounded-xl border border-dashed border-[#d99ab3] px-3 py-2 text-xs text-[#641331]">
              Analyse des données métier…
            </p>
          ) : null}
        </section>
      )}
      <div ref={endRef} className="scroll-mb-[240px]" />

      <div className="pointer-events-none fixed inset-x-0 bottom-[calc(var(--rb-nav-space,96px)-6px)] z-40 px-3 lg:hidden">
        <div className="pointer-events-auto mx-auto max-w-[420px] rounded-2xl border border-[#efdee6] bg-white/95 p-2 shadow-[0_8px_30px_rgba(34,24,32,0.12)] backdrop-blur-md">
          {quickOpen ? (
            <div id="ai-quick-actions" className="mb-2 grid max-h-[40dvh] grid-cols-2 gap-1.5 overflow-y-auto overscroll-contain">
              {[...QUICK_PROMPTS, ...FAST_PROMPTS].map((item) => (
                <button
                  key={item.label}
                  type="button"
                  disabled={busy}
                  onClick={() => ask(item.prompt)}
                  className="flex min-h-11 items-center gap-1.5 rounded-xl bg-[#f8ebf1] px-2 text-left text-[13px] font-semibold text-[#641331] disabled:opacity-50"
                >
                  <item.icon size={15} className="shrink-0" aria-hidden />
                  {item.label}
                </button>
              ))}
            </div>
          ) : null}
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => setQuickOpen((v) => !v)}
              aria-expanded={quickOpen}
              aria-controls={quickOpen ? "ai-quick-actions" : undefined}
              className="flex min-h-11 items-center gap-1 text-xs font-bold text-[#981C52]"
            >
              <Zap size={14} aria-hidden />
              Actions éclair
            </button>
            <span className="text-[11px] text-[#725d68]">Données institut</span>
          </div>
          <form className="flex items-center gap-1.5" onSubmit={handleSubmit}>
            <input
              className="h-11 min-w-0 flex-1 rounded-xl border border-[#efdee6] bg-white px-3 text-base outline-none focus:border-[#981C52]"
              aria-label="Votre question"
              placeholder="Écrivez votre question…"
              enterKeyHint="send"
              maxLength={4000}
              value={message}
              onChange={(e) => onMessageChange(e.target.value)}
              disabled={busy}
            />
            <button
              type="submit"
              disabled={busy || !message.trim()}
              className="rb-btn-accent grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-[#641331] text-white disabled:opacity-40"
              aria-label="Envoyer"
            >
              <ArrowUp size={18} aria-hidden />
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}

const action =
  "inline-flex min-h-11 min-w-0 flex-1 items-center justify-center gap-1 rounded-xl bg-[#f8ebf1] px-1 text-center text-[13px] font-semibold text-[#641331]";
