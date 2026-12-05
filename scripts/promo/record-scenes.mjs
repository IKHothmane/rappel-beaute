// Enregistre les scènes de la pub (parcours en lecture seule, aucun clic d'écriture) sur l'app réelle.
// Identifiants uniquement via l'environnement. Sortie : <OUT>/clips/*.webm (1080x1920).
import { chromium } from "@playwright/test";
import fs from "node:fs";

const BASE = process.env.PROMO_BASE_URL || "https://app.rappelbeauty.com";
const OUT = process.env.PROMO_OUT || "instagram-launch";
// PROMO_MODE=web : bureau 16:9 (1920x1080) ; sinon mobile 9:16 (1080x1920).
const WEB = process.env.PROMO_MODE === "web";
const W = WEB ? 1200 : 405, H = WEB ? 675 : 720; // pixels CSS (l'app applique html{zoom:.8})
const SIZE = WEB ? { width: 1920, height: 1080 } : { width: 1080, height: 1920 };
const DPR = SIZE.width / W;
const CLIPS = WEB ? "clips-web" : "clips";
fs.mkdirSync(`${OUT}/${CLIPS}`, { recursive: true });

// [fichier, route, [[scrollY, durée ms], ...] ] — pauses courtes pour que le regard se pose.
const SCENES = WEB
  ? JSON.parse(process.env.PROMO_WEB_SCENES || "null") ?? [
      ["w1-dashboard", "dashboard", [[0, 1500], [180, 2000], [180, 1200]]],
      ["w2-analytics", "analytics", [[430, 1200], [540, 2200], [540, 1200]]],
      ["w3-loyalty", "loyalty", [[0, 1500], [330, 2200], [330, 1000]]],
      ["w4-caisse", "cash-register", [[0, 1500], [420, 2200], [420, 1000]]],
    ]
  : [
      ["s1-dashboard", "dashboard", [[0, 1200], [330, 1900], [330, 1200]]],
      ["s2-analytics", "analytics", [[300, 900], [450, 2200], [450, 1400]]],
      ["s3-loyalty", "loyalty", [[0, 1800], [200, 1800], [200, 800]]],
      ["s4-caisse", "cash-register", [[0, 1800], [140, 1800], [140, 800]]],
    ];

const MASK = () => {
  // Habillage de démo : retire le compteur d'essai et le badge de notifications (cosmétique, rien n'est modifié côté serveur).
  const head = [...document.querySelectorAll("header *, nav *")].filter((e) => e.getBoundingClientRect().top < 110);
  for (const e of head) {
    if (e.children.length === 0 && /^Essai\b/.test((e.textContent || "").trim())) (e.closest("button,a,div") || e).style.visibility = "hidden";
    if (e.children.length === 0 && /^\d{1,3}$/.test((e.textContent || "").trim()) && e.getBoundingClientRect().width < 40) e.style.visibility = "hidden";
  }
};

const smoothScroll = (page, to, ms) =>
  page.evaluate(
    ([to, ms]) =>
      new Promise((res) => {
        const from = scrollY, t0 = performance.now();
        const ease = (t) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);
        const step = (now) => {
          const t = Math.min(1, (now - t0) / ms);
          scrollTo(0, from + (to - from) * ease(t));
          t < 1 ? requestAnimationFrame(step) : res();
        };
        requestAnimationFrame(step);
      }),
    [to, ms],
  );

const browser = await chromium.launch();
const ctxOpts = { viewport: { width: W, height: H }, deviceScaleFactor: DPR, isMobile: !WEB, hasTouch: !WEB, locale: "fr-FR" };

const lc = await browser.newContext(ctxOpts);
const lp = await lc.newPage();
await lp.goto(`${BASE}/login/`, { waitUntil: "networkidle" });
await lp.fill('input[name="email"]', process.env.PROMO_EMAIL);
await lp.fill('input[type="password"]', process.env.PROMO_PASSWORD);
await Promise.all([lp.waitForLoadState("networkidle"), lp.click('button[type="submit"]')]);
await lp.waitForTimeout(1500);
const state = await lc.storageState();
await lc.close();

for (const [name, route, steps] of SCENES) {
  const ctx = await browser.newContext({ ...ctxOpts, storageState: state });
  const page = await ctx.newPage();
  await page.goto(`${BASE}/${route}/`, { waitUntil: "networkidle" });
  await page.waitForTimeout(1500);
  await page.evaluate(MASK);
  await page.evaluate((y) => scrollTo(0, y), steps[0][0]); // départ directement sur la zone utile
  await page.waitForTimeout(400);
  // Capture CDP à la densité réelle (1080x1920 pixels physiques) : texte net, contrairement à recordVideo.
  const cdp = await ctx.newCDPSession(page);
  const frames = [];
  cdp.on("Page.screencastFrame", async (f) => {
    frames.push({ data: f.data, ts: f.metadata.timestamp });
    await cdp.send("Page.screencastFrameAck", { sessionId: f.sessionId }).catch(() => {});
  });
  await cdp.send("Page.startScreencast", { format: "jpeg", quality: 92, maxWidth: SIZE.width, maxHeight: SIZE.height, everyNthFrame: 1 });
  for (const [y, ms] of steps) await smoothScroll(page, y, ms);
  await page.waitForTimeout(150);
  await cdp.send("Page.stopScreencast");
  await ctx.close();

  const dir = `${OUT}/${CLIPS}/${name}`;
  if (process.env.PROMO_SHOTS) fs.writeFileSync(`${OUT}/${CLIPS}-${name}.jpg`, Buffer.from(frames[frames.length - 1].data, "base64"));
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  let list = "";
  frames.forEach((f, i) => {
    const file = `f${String(i).padStart(5, "0")}.jpg`;
    fs.writeFileSync(`${dir}/${file}`, Buffer.from(f.data, "base64"));
    const next = frames[i + 1]?.ts ?? f.ts + 0.1;
    list += `file '${file}'\nduration ${Math.max(0.005, next - f.ts).toFixed(4)}\n`;
  });
  list += `file 'f${String(frames.length - 1).padStart(5, "0")}.jpg'\n`;
  fs.writeFileSync(`${dir}/list.txt`, list);
  const span = frames.at(-1).ts - frames[0].ts;
  console.log("ok", name, `${frames.length} images, ${span.toFixed(1)} s, ${(frames.length / span).toFixed(0)} i/s`);
}
await browser.close();
