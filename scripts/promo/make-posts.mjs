// Génère les visuels de publication Instagram (PNG 1080x1350) + la photo de profil (1080x1080).
// Captures de l'app réelle en lecture seule ; identifiants uniquement via l'environnement.
import { chromium } from "@playwright/test";
import fs from "node:fs";

const BASE = process.env.PROMO_BASE_URL || "https://app.rappelbeauty.com";
const OUT = process.env.PROMO_OUT || "instagram-launch";
const POSTS = `${OUT}/posts`;
fs.mkdirSync(POSTS, { recursive: true });

const MASK = () => {
  const head = [...document.querySelectorAll("header *, nav *")].filter((e) => e.getBoundingClientRect().top < 110);
  for (const e of head) {
    if (e.children.length === 0 && /^Essai\b/.test((e.textContent || "").trim())) (e.closest("button,a,div") || e).style.visibility = "hidden";
    if (e.children.length === 0 && /^\d{1,3}$/.test((e.textContent || "").trim()) && e.getBoundingClientRect().width < 40) e.style.visibility = "hidden";
  }
};

const browser = await chromium.launch();
const mobile = { viewport: { width: 405, height: 720 }, deviceScaleFactor: 2.667, isMobile: true, hasTouch: true, locale: "fr-FR" };

// 1. Captures de l'app
const lc = await browser.newContext(mobile);
const lp = await lc.newPage();
await lp.goto(`${BASE}/login/`, { waitUntil: "networkidle" });
await lp.fill('input[name="email"]', process.env.PROMO_EMAIL);
await lp.fill('input[type="password"]', process.env.PROMO_PASSWORD);
await Promise.all([lp.waitForLoadState("networkidle"), lp.click('button[type="submit"]')]);
await lp.waitForTimeout(1500);
const state = await lc.storageState();
await lc.close();

const SHOTS = { dashboard: ["dashboard", 0], analytics: ["analytics", 300], loyalty: ["loyalty", 0], caisse: ["cash-register", 0] };
const img = {};
for (const [k, [route, y]] of Object.entries(SHOTS)) {
  const ctx = await browser.newContext({ ...mobile, storageState: state });
  const p = await ctx.newPage();
  await p.goto(`${BASE}/${route}/`, { waitUntil: "networkidle" });
  await p.waitForTimeout(1500);
  await p.evaluate(MASK);
  await p.evaluate((y) => scrollTo(0, y), y);
  await p.waitForTimeout(500);
  img[k] = "data:image/png;base64," + (await p.screenshot()).toString("base64");
  await ctx.close();
}
const logo = "data:image/webp;base64," + fs.readFileSync("public/brand/logo.webp").toString("base64");

// 2. Modèles
const css = `
*{box-sizing:border-box;margin:0}
body{width:1080px;font-family:'Segoe UI',Arial,sans-serif;color:#3A0F25;background:linear-gradient(160deg,#FFF1F6 0%,#FBD9E6 100%);overflow:hidden;position:relative}
.post{height:1350px}.sq{height:1080px}
.logo{display:block;margin:0 auto}
h1{font-family:Georgia,serif;font-weight:700;text-align:center;line-height:1.12}
.sub{color:#B8004A;font-weight:700;text-align:center}
.phone{position:absolute;left:50%;transform:translateX(-50%);width:560px;border:14px solid #2a0a1a;border-radius:70px;overflow:hidden;box-shadow:0 40px 90px rgba(90,15,50,.35);background:#fff}
.phone img{display:block;width:100%}
.cta{position:absolute;left:50%;transform:translateX(-50%);background:#B8004A;color:#fff;font-weight:700;border-radius:20px;white-space:nowrap}
.tag{position:absolute;top:44px;right:56px;font-weight:700;font-size:26px;color:#8A0F45;letter-spacing:.5px}
`;
const page = (cls, body) => `<!doctype html><meta charset="utf-8"><style>${css}</style><body class="${cls}">${body}</body>`;

const T = {
  "post1-accroche": page("post", `
    <img class="logo" src="${logo}" style="width:400px;margin-top:50px">
    <h1 style="font-size:92px;margin-top:40px">Encore un carnet<br>de rendez-vous ?</h1>
    <div class="sub" style="font-size:56px;margin-top:26px">Il existe mieux.</div>
    <div class="phone" style="top:690px"><img src="${img.dashboard}"></div>`),
  "post2-fonctionnalites": page("post", `
    <img class="logo" src="${logo}" style="width:340px;margin-top:40px">
    <h1 style="font-size:80px;margin-top:26px">Tout pour gérer<br>votre institut</h1>
    <div style="margin:46px 90px 0;font-size:46px;line-height:1.25">
      ${["Agenda sans conflits", "Fiche clientes 360°", "Caisse et clôture en 1 minute", "Fidélité et avis clients", "Statistiques claires", "Rappels WhatsApp"]
        .map((t) => `<div style="display:flex;align-items:center;gap:26px;margin-bottom:30px"><span style="flex:none;width:58px;height:58px;border-radius:50%;background:#B8004A;color:#fff;font-size:36px;display:flex;align-items:center;justify-content:center">✓</span><span style="font-weight:600">${t}</span></div>`).join("")}
    </div>
    <div class="cta" style="top:1180px;font-size:44px;padding:26px 56px">Essai gratuit · rappelbeauty.com</div>`),
  "post3-chiffres": page("post", `
    <img class="logo" src="${logo}" style="width:340px;margin-top:40px">
    <h1 style="font-size:80px;margin-top:26px">Votre chiffre d'affaires,<br>enfin lisible</h1>
    <div class="sub" style="font-size:44px;margin-top:20px">Suivez votre activité en temps réel</div>
    <div class="phone" style="top:640px"><img src="${img.analytics}"></div>`),
  "post4-fidelite": page("post", `
    <img class="logo" src="${logo}" style="width:340px;margin-top:40px">
    <h1 style="font-size:80px;margin-top:26px">Fidélisez vos clientes<br>sans effort</h1>
    <div class="sub" style="font-size:44px;margin-top:20px">Carte de fidélité, passages et récompenses</div>
    <div class="phone" style="top:640px"><img src="${img.loyalty}"></div>`),
  "photo-de-profil": page("sq", `<div style="height:1080px;display:flex;align-items:center;justify-content:center"><img src="${logo}" style="width:880px"></div>`),
};

const out = await browser.newContext({ viewport: { width: 1080, height: 1350 }, deviceScaleFactor: 1 });
for (const [name, html] of Object.entries(T)) {
  const p = await out.newPage();
  const h = name === "photo-de-profil" ? 1080 : 1350;
  await p.setViewportSize({ width: 1080, height: h });
  await p.setContent(html, { waitUntil: "load" });
  await p.waitForTimeout(300);
  await p.screenshot({ path: `${POSTS}/${name}.png`, clip: { x: 0, y: 0, width: 1080, height: h } });
  await p.close();
  console.log("ok", name);
}
await browser.close();
