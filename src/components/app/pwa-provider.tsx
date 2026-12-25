"use client";

import { usePathname } from "next/navigation";
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { Download, Share2, Smartphone } from "lucide-react";

type InstallEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
};
const PwaContext = createContext<{ installed: boolean; prompt: InstallEvent | null; ios: boolean; supported: boolean; clearPrompt: () => void } | null>(null);

export function PwaProvider({ children }: { children: ReactNode }) {
  const path = usePathname().replace(/^\/domains\/app/, "");
  const publicBooking = path.startsWith("/book/") || path === "/book";
  const [prompt, setPrompt] = useState<InstallEvent | null>(null);
  const [installed, setInstalled] = useState(false);
  const [ios, setIos] = useState(false);
  const [supported, setSupported] = useState(false);
  useEffect(() => {
    if (publicBooking) return;
    const media = window.matchMedia("(display-mode: standalone)");
    const nav = navigator as Navigator & { standalone?: boolean };
    const sync = () => setInstalled(media.matches || nav.standalone === true);
    const onPrompt = (event: Event) => { event.preventDefault(); setPrompt(event as InstallEvent); };
    const onInstalled = () => { setPrompt(null); setInstalled(true); };
    sync();
    setIos(/iPad|iPhone|iPod/.test(nav.userAgent) || (nav.platform === "MacIntel" && nav.maxTouchPoints > 1));
    media.addEventListener("change", sync);
    window.addEventListener("beforeinstallprompt", onPrompt);
    window.addEventListener("appinstalled", onInstalled);
    if (window.isSecureContext && "serviceWorker" in nav) {
      void nav.serviceWorker.register("/sw.js", { scope: "/", updateViaCache: "none" })
        .then(() => setSupported(true))
        .catch(() => setSupported(false));
    }
    return () => {
      media.removeEventListener("change", sync);
      window.removeEventListener("beforeinstallprompt", onPrompt);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, [publicBooking]);
  return <PwaContext.Provider value={{ installed, prompt, ios, supported, clearPrompt: () => setPrompt(null) }}>{children}</PwaContext.Provider>;
}

export function PwaInstallCard() {
  const state = useContext(PwaContext);
  const [expanded, setExpanded] = useState(false);
  const [busy, setBusy] = useState(false);
  if (!state || state.installed || !state.supported) return null;
  async function install() {
    const event = state?.prompt;
    if (!event) { setExpanded((open) => !open); return; }
    setBusy(true);
    try {
      await event.prompt();
      await event.userChoice;
    } catch {
      setExpanded(true);
    } finally {
      state?.clearPrompt();
      setBusy(false);
    }
  }
  return (
    <section className="rb-install-card" aria-label="Installation de l’application">
      <button type="button" onClick={() => void install()} disabled={busy}
        aria-expanded={!state.prompt ? expanded : undefined}
        className="flex min-h-16 w-full items-center gap-3 p-4 text-left">
        <span className="rb-menu-icon"><Smartphone size={20} aria-hidden /></span>
        <span className="min-w-0 flex-1"><span className="block text-sm font-semibold">Télécharger l’application</span>
          <span className="block text-xs text-ink/65">Sur votre écran d’accueil</span></span>
        <Download size={20} className="shrink-0 text-primary" aria-hidden />
      </button>
      {expanded ? <p className="flex gap-2 px-4 pb-4 text-xs leading-relaxed text-ink/70">
        <Share2 size={17} className="shrink-0" aria-hidden />
        {state.ios ? "Dans Safari, ouvrez le menu Partager puis choisissez Sur l’écran d’accueil." : "Ouvrez le menu de votre navigateur et choisissez Installer l’application ou Ajouter à l’écran d’accueil."}
      </p> : null}
    </section>
  );
}
