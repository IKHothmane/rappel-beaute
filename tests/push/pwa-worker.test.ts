import { readFileSync } from "node:fs";
import vm from "node:vm";
import { describe, expect, it, vi } from "vitest";
import sharp from "sharp";

const worker = readFileSync("public/sw.js", "utf8");
function environment() {
  const events = new Map<string, (event: any) => void>();
  const fetch = vi.fn();
  const openWindow = vi.fn();
  const showNotification = vi.fn().mockResolvedValue(undefined);
  vm.runInNewContext(worker, {
    self: { location: { origin: "https://app.example.test" }, addEventListener: (type: string, fn: (event: any) => void) => events.set(type, fn), clients: { openWindow }, registration: { showNotification } },
    fetch, URL, Response,
  });
  return { events, fetch, openWindow, showNotification };
}
describe("PWA sans stockage privé", () => {
  it("fournit un manifeste installable et des PNG réellement aux bonnes tailles", async () => {
    const manifest = JSON.parse(readFileSync("public/app.webmanifest", "utf8"));
    expect(manifest.start_url).toBe("/dashboard/");
    expect(manifest.display).toBe("standalone");
    expect(manifest.scope).toBe("/");
    for (const item of manifest.icons) {
      const meta = await sharp("public" + item.src).metadata();
      expect(meta.format).toBe("png");
      expect(meta.width + "x" + meta.height).toBe(item.sizes);
    }
    expect(manifest.icons.some((item: { purpose: string }) => item.purpose === "maskable")).toBe(true);
  });
  it("ne gère ni mutations ni requêtes API ni sous-ressources", () => {
    const { events, fetch } = environment();
    for (const request of [
      { method: "POST", mode: "navigate", url: "https://app.example.test/api/appointments/" },
      { method: "GET", mode: "cors", url: "https://app.example.test/api/customers/" },
      { method: "GET", mode: "navigate", url: "https://other.example.test/" },
    ]) {
      const respondWith = vi.fn();
      events.get("fetch")!({ request, respondWith });
      expect(respondWith).not.toHaveBeenCalled();
    }
    expect(fetch).not.toHaveBeenCalled();
    expect(worker).not.toMatch(/caches\.(open|put|match)/);
  });
  it("retourne la vraie réponse réseau sans la réécrire", async () => {
    const { events, fetch } = environment();
    const upstream = new Response("Institut", {status: 200});
    fetch.mockResolvedValue(upstream);
    const respondWith = vi.fn();
    events.get("fetch")!({ request: { method: "GET", mode: "navigate", url: "https://app.example.test/dashboard/" }, respondWith });
    expect(await respondWith.mock.calls[0][0]).toBe(upstream);
  });
  it("affiche un écran hors ligne générique sans conserver une réponse personnelle", async () => {
    const { events, fetch } = environment();
    fetch.mockRejectedValue(new Error("offline"));
    const respondWith = vi.fn();
    events.get("fetch")!({ request: { method: "GET", mode: "navigate", url: "https://app.example.test/dashboard/" }, respondWith });
    const response: Response = await respondWith.mock.calls[0][0];
    expect(response.status).toBe(503);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.text()).toContain("Connexion indisponible");
  });
  it.each(["//evil.test", "/\\evil.test", "https://evil.test/"])("refuse les liens de notification externes %s", (url) => {
    const { events, openWindow } = environment();
    events.get("notificationclick")!({ notification: { close: vi.fn(), data: { url } }, waitUntil: vi.fn() });
    expect(openWindow).toHaveBeenCalledWith("/");
  });
  it("affiche une notification système quand aucune page n’est ouverte", async () => {
    const { events, showNotification } = environment();
    const waitUntil = vi.fn();
    events.get("push")!({ data: { json: () => ({title:"Rappel Beauty",body:"Nouvelle alerte",url:"/notifications/",tag:"rb-staff-notification"}) },waitUntil });
    await waitUntil.mock.calls[0][0];
    expect(showNotification).toHaveBeenCalledWith("Rappel Beauty", {body:"Nouvelle alerte",icon:"/pwa/icon-192.png",tag:"rb-staff-notification",data:{url:"/notifications/"}});
  });
  it("conserve les liens internes de notification", () => {
    const { events, openWindow } = environment();
    events.get("notificationclick")!({ notification: { close: vi.fn(), data: { url: "/agenda/?date=2026-12-25" } }, waitUntil: vi.fn() });
    expect(openWindow).toHaveBeenCalledWith("/agenda/?date=2026-12-25");
  });
});
