"use client";

import { useCallback, useEffect, useState } from "react";
import { BellRing, BellOff, Smartphone } from "lucide-react";

type Config = { configured: boolean; eligible: boolean; publicKey: string | null };
type DeviceState = "loading" | "unsupported" | "denied" | "inactive" | "active" | "unavailable";

async function call<T>(body: Record<string, unknown>): Promise<T> {
  const response = await fetch("/api/notifications/push", {
    method: "POST", headers: { "Content-Type": "application/json" }, credentials: "same-origin",
    body: JSON.stringify(body),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(typeof result.error === "string" ? result.error : "Opération impossible.");
  return result as T;
}

function applicationKey(key: string): Uint8Array<ArrayBuffer> {
  const raw = atob(key.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(key.length / 4) * 4, "="));
  return Uint8Array.from(raw, (char) => char.charCodeAt(0));
}

function supportsPush() {
  return window.isSecureContext && "Notification" in window && "PushManager" in window && "serviceWorker" in navigator;
}

async function registration() {
  await navigator.serviceWorker.register("/sw.js", {scope:"/",updateViaCache:"none"});
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([navigator.serviceWorker.ready, new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error("Installation du service de notifications indisponible.")), 10_000);
    })]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export function StaffPushCard() {
  const [state, setState] = useState<DeviceState>("loading");
  const [config, setConfig] = useState<Config | null>(null);
  const [busy,setBusy] = useState(false);
  const [message,setMessage] = useState("");
  const refresh = useCallback(async () => {
    if (!supportsPush()) { setState("unsupported"); return; }
    if (Notification.permission === "denied") { setState("denied"); return; }
    try {
      const cfg = await call<Config>({action:"config"});
      setConfig(cfg);
      if (!cfg.configured || !cfg.eligible || !cfg.publicKey) { setState("unavailable"); return; }
      const service = await registration();
      const sub = await service.pushManager.getSubscription();
      if (Notification.permission === "granted" && sub) {
        const status = await call<{enabled:boolean}>({action:"status",endpoint:sub.endpoint});
        setState(status.enabled ? "active" : "inactive");
      } else setState("inactive");
    } catch { setState("unavailable"); }
  },[]);
  useEffect(() => { void refresh(); },[refresh]);

  async function enable() {
    if (!config?.publicKey || busy) return;
    setBusy(true);
    setMessage("");
    try {
      // Called directly in the tap handler, never at startup.
      const permission = Notification.permission === "granted" ? "granted" : await Notification.requestPermission();
      if (permission !== "granted") { setState(permission === "denied" ? "denied" : "inactive"); return; }
      const service = await registration();
      const sub = await service.pushManager.getSubscription() ?? await service.pushManager.subscribe({
        userVisibleOnly:true, applicationServerKey:applicationKey(config.publicKey),
      });
      const keys = sub.toJSON().keys;
      await call({action:"enable",endpoint:sub.endpoint,p256dh:keys?.p256dh,auth:keys?.auth,expirationTime:sub.expirationTime});
      setState("active");
      setMessage("Notifications activées sur cet appareil.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Activation impossible.");
    } finally { setBusy(false); }
  }

  async function operate(action:"test"|"disable") {
    if (busy) return;
    setBusy(true); setMessage("");
    try {
      const service = await registration();
      const sub = await service.pushManager.getSubscription();
      if (!sub) { setState("inactive"); return; }
      await call({action,endpoint:sub.endpoint});
      if (action === "disable") { setState("inactive"); setMessage("Notifications désactivées sur cet appareil."); }
      else setMessage("Test transmis au service de notifications. Vérifiez votre téléphone.");
    } catch (error) { setMessage(error instanceof Error ? error.message : "Opération impossible."); }
    finally { setBusy(false); }
  }

  return (
    <section className="rb-staff-push-card surface mb-4 flex flex-col gap-3 rounded-2xl border border-line bg-white p-4" aria-label="Notifications sur cet appareil">
      <div className="flex min-w-0 items-start gap-3">
        <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
          {state === "active" ? <BellRing size={22} aria-hidden /> : state === "denied" ? <BellOff size={22} aria-hidden /> : <Smartphone size={22} aria-hidden />}
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="text-base font-semibold text-ink">Notifications sur cet appareil</h2>
          <p className="mt-1 text-sm leading-relaxed text-on-surface-variant">
            {state === "active" ? "Activées. Les nouvelles alertes peuvent arriver même si votre application est fermée." :
             state === "unsupported" ? "Sur iPhone, ajoutez Rappel Beauty à votre écran d’accueil, puis ouvrez-le depuis son icône. Sur Android, utilisez un navigateur compatible." :
             state === "denied" ? "Les notifications sont bloquées. Autorisez-les dans les réglages de votre navigateur ou de votre téléphone." :
             state === "unavailable" ? "Service indisponible ou session temporaire. Reconnectez-vous en conservant votre session, puis réessayez." :
             state === "loading" ? "Vérification de cet appareil…" :
             "Recevez les nouvelles alertes, même lorsque vous ne consultez pas Rappel Beauty."}
          </p>
          {state === "active" && <p className="mt-1 text-xs text-on-surface-variant">Aucune donnée cliente ne s’affiche sur votre écran verrouillé.</p>}
        </div>
      </div>
      {state === "inactive" && <button className="btn-primary min-h-11 w-full" type="button" disabled={busy} onClick={() => void enable()}>{busy ? "Activation…" : "Activer les notifications"}</button>}
      {state === "active" && <div className="grid grid-cols-1 gap-2 min-[360px]:grid-cols-2">
        <button className="btn-primary min-h-11" type="button" disabled={busy} onClick={() => void operate("test")}>Tester</button>
        <button className="btn-ghost min-h-11" type="button" disabled={busy} onClick={() => void operate("disable")}>Désactiver</button>
      </div>}
      {(state === "unavailable" || state === "denied") && <button type="button" className="btn-ghost min-h-11" onClick={() => void refresh()}>Vérifier à nouveau</button>}
      {message && <p role="status" className="break-words text-sm text-on-surface-variant">{message}</p>}
    </section>
  );
}
