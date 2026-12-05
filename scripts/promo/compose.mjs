// Assemble la vidéo finale H.264 à partir des scènes enregistrées.
//   mobile (défaut) : Reel 1080x1920  -> <OUT>/rappel-beauty-pub.mp4
//   PROMO_MODE=web  : bureau 1920x1080 -> <OUT>/rappel-beauty-pub-web.mp4
// FFMPEG = chemin de l'exécutable ffmpeg (variable d'environnement).
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const FFMPEG = process.env.FFMPEG;
const OUT = process.env.PROMO_OUT || "instagram-launch";
const WEB = process.env.PROMO_MODE === "web";
if (!FFMPEG) throw new Error("FFMPEG requis");
const W = path.resolve(OUT, WEB ? "work-web" : "work");
fs.mkdirSync(W, { recursive: true });
const LOGO = path.resolve("public/brand/logo.webp");
const SERIF = "C\\:/Windows/Fonts/georgiab.ttf";
const SANS = "C\\:/Windows/Fonts/segoeuib.ttf";
const FADE = 0.4;
const SIZE = WEB ? "1920x1080" : "1080x1920";
const CLIPS = WEB ? "clips-web" : "clips";
const ENC = ["-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "17"];

const run = (args) => {
  const r = spawnSync(FFMPEG, ["-v", "error", "-y", ...args], { cwd: W, encoding: "utf8" });
  if (r.status !== 0) throw new Error(r.stderr || "ffmpeg a échoué");
};
const txt = (name, s) => (fs.writeFileSync(path.join(W, name), s, "utf8"), name);

// Une ligne de texte par fichier pour maîtriser les césures. x = expression ffmpeg (centré par défaut).
const lines = (prefix, arr, { font, size, color, y0, gap, x = "(w-text_w)/2", extra = "" }) =>
  arr.map((s, i) => `drawtext=fontfile='${font}':textfile='${txt(`${prefix}${i}.txt`, s)}':fontsize=${size}:fontcolor=${color}:x=${x}:y=${y0 + i * gap}${extra}`).join(",");

// Mise en page des écrans d'intro/outro : mobile = logo en haut, texte dessous ; web = logo à gauche, texte à droite.
const L = WEB
  ? { logoW: 720, logoPos: "180:(H-h)/2", tx: "1000", introY: 400, introGap: 110, introSize: 84, introSub: 650, outY: 340, outGap: 90, outSize: 64, outSub: 590, urlY: 720, subSize: 56, urlSize: 66, tp: "text_w" }
  : { logoW: 760, logoPos: "(W-w)/2:330", tx: "(w-text_w)/2", introY: 900, introGap: 120, introSize: 92, introSub: 1230, outY: 860, outGap: 96, outSize: 70, outSub: 1130, urlY: 1290, subSize: 58, urlSize: 64 };
const lavfi = (d) => ["-f", "lavfi", "-i", `color=c=0xFFF1F6:s=${SIZE}:r=30:d=${d}`, "-i", LOGO];
const base = `[1:v]scale=${L.logoW}:-1[lg];[0:v][lg]overlay=${L.logoPos}[b];[b]`;

const segs = [];

// 1. Intro
run([
  ...lavfi(3), "-filter_complex",
  base +
    lines("i", ["Encore un carnet", "de rendez-vous ?"], { font: SERIF, size: L.introSize, color: "0x3A0F25", y0: L.introY, gap: L.introGap, x: L.tx }) + "," +
    lines("is", ["Il existe mieux."], { font: SANS, size: L.subSize, color: "0xB8004A", y0: L.introSub, gap: 0, x: L.tx }),
  "-t", "3", ...ENC, "seg0.mp4",
]);
segs.push({ f: "seg0.mp4", d: 3 });

// 2. Scènes de l'app avec légende
const SCENES = WEB
  ? [
      ["w1-dashboard", ["Tout votre institut en un coup d'œil"], 4.8],
      ["w2-analytics", ["Votre chiffre d'affaires, enfin lisible"], 4.8],
      ["w3-loyalty", ["Fidélisez vos clientes sans effort"], 4.8],
      ["w4-caisse", ["Encaissez et clôturez votre caisse en 1 minute"], 4.8],
    ]
  : [
      ["s1-dashboard", ["Tout votre institut", "en un coup d'œil"], 4.8],
      ["s2-analytics", ["Votre chiffre d'affaires,", "enfin lisible"], 4.8],
      ["s3-loyalty", ["Fidélisez vos clientes", "sans effort"], 4.8],
      ["s4-caisse", ["Encaissez et clôturez", "votre caisse en 1 minute"], 4.8],
    ];
SCENES.forEach(([name, cap, d], i) => {
  const clip = path.resolve(OUT, CLIPS, `${name}.mp4`);
  // Images CDP (durées variables) -> vidéo 30 i/s ; la dernière image est prolongée pour tenir la durée voulue.
  run(["-f", "concat", "-safe", "0", "-i", path.resolve(OUT, CLIPS, name, "list.txt"),
    "-vf", `fps=30,scale=${SIZE.replace("x", ":")},tpad=stop_mode=clone:stop_duration=4`, "-t", String(d),
    "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "16", clip]);
  const drawn = lines(`c${i}_`, cap, {
    font: SERIF, size: WEB ? 56 : 62, color: "white", y0: WEB ? 930 : 1500, gap: 84,
    extra: `:box=1:boxcolor=0x8A0F45@0.93:boxborderw=${WEB ? 22 : 26}:enable='between(t,0.35,${d - 0.2})'`,
  });
  run(["-i", clip, "-vf", `fps=30,${drawn}`, "-t", String(d), ...ENC, `seg${i + 1}.mp4`]);
  segs.push({ f: `seg${i + 1}.mp4`, d });
});

// 3. Outro
run([
  ...lavfi(4), "-filter_complex",
  base +
    lines("o", ["Le logiciel des instituts", "de beauté"], { font: SERIF, size: L.outSize, color: "0x3A0F25", y0: L.outY, gap: L.outGap, x: L.tx }) + "," +
    lines("os", ["Essayez gratuitement"], { font: SANS, size: L.subSize, color: "0xB8004A", y0: L.outSub, gap: 0, x: L.tx }) + "," +
    `drawtext=fontfile='${SANS}':textfile='${txt("url.txt", "rappelbeauty.com")}':fontsize=${L.urlSize}:fontcolor=white:x=${L.tx}:y=${L.urlY}:box=1:boxcolor=0xB8004A:boxborderw=28`,
  "-t", "4", ...ENC, "seg6.mp4",
]);
segs.push({ f: "seg6.mp4", d: 4 });

// 4. Fondu enchaîné + piste audio silencieuse (compatibilité des plateformes)
const inputs = segs.flatMap((s) => ["-i", s.f]);
let chain = "";
let acc = segs[0].d;
let prev = "[0:v]";
segs.slice(1).forEach((s, i) => {
  const out = i === segs.length - 2 ? "[v]" : `[x${i}]`;
  chain += `${prev}[${i + 1}:v]xfade=transition=fade:duration=${FADE}:offset=${(acc - FADE).toFixed(2)}${out};`;
  acc += s.d - FADE;
  prev = out;
});
const final = path.resolve(OUT, WEB ? "rappel-beauty-pub-web.mp4" : "rappel-beauty-pub.mp4");
run([
  ...inputs, "-f", "lavfi", "-i", "anullsrc=r=44100:cl=stereo",
  "-filter_complex", chain.slice(0, -1),
  "-map", "[v]", "-map", `${segs.length}:a`, "-t", acc.toFixed(2),
  "-c:v", "libx264", "-preset", "slow", "-crf", "18", "-pix_fmt", "yuv420p", "-r", "30",
  "-c:a", "aac", "-b:a", "128k", "-shortest", "-movflags", "+faststart", final,
]);
console.log("OK", final, `${acc.toFixed(1)} s`);
