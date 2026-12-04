import { describe, expect, it } from "vitest";
import { svgRejectionReason, validateLogoUpload } from "@/lib/storage/image-upload";

/** Y-9 (partie SVG) : un SVG téléversé ne doit déclencher aucune requête externe, sans casser les logos simples. */
const svg = (body: string, attrs = "") => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"${attrs}>${body}</svg>`);

describe("SVG : références externes refusées", () => {
  it.each([
    ["href externe sur image", '<image href="https://attacker.test/pixel.png" width="1" height="1"/>'],
    ["xlink:href externe sur image", '<image xlink:href="https://attacker.test/pixel.png"/>'],
    ["href sans schéma", '<image href="//attacker.test/p.png"/>'],
    ["use vers un fichier externe", '<use href="https://attacker.test/sprite.svg#a"/>'],
    ["use relatif vers un autre fichier", '<use xlink:href="other.svg#a"/>'],
    ["lien externe", '<a href="https://attacker.test/"><rect width="1" height="1"/></a>'],
    ["feImage externe", '<filter id="f"><feImage href="https://attacker.test/p.png"/></filter>'],
    ["url() externe dans un attribut", '<rect fill="url(https://attacker.test/p.png)" width="1" height="1"/>'],
    ["url() externe entre guillemets", "<rect style=\"fill:url('https://attacker.test/p.png')\" width=\"1\" height=\"1\"/>"],
    ["url() externe dans une feuille", "<style>.a{background:url(//attacker.test/p.png)}</style><rect class=\"a\"/>"],
    ["@import", "<style>@import url(//attacker.test/a.css);</style><rect/>"],
    ["@import sans url()", '<style>@import "//attacker.test/a.css";</style><rect/>'],
    ["échappement CSS masquant url(", "<style>.a{background:u\\72l(//attacker.test/p.png)}</style><rect class=\"a\"/>"],
    ["image-set", "<style>.a{background:image-set('//attacker.test/p.png' 1x)}</style><rect class=\"a\"/>"],
    ["animation de href", '<a><set attributeName="href" to="https://attacker.test/"/><rect/></a>'],
    ["href en référence numérique", '<image &#104;ref="https://attacker.test/p.png"/>'],
    ["entité XML", '<!DOCTYPE svg [<!ENTITY x SYSTEM "https://attacker.test/x">]><svg xmlns="http://www.w3.org/2000/svg">&x;</svg>'],
    ["DOCTYPE", '<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd"><svg xmlns="http://www.w3.org/2000/svg"/>'],
    ["feuille de style XML externe", '<?xml-stylesheet href="https://attacker.test/a.css"?><svg xmlns="http://www.w3.org/2000/svg"/>'],
  ])("rejette : %s", (_label, input) => {
    const buf = input.startsWith("<!DOCTYPE") || input.startsWith("<?xml-stylesheet") ? Buffer.from(input) : svg(input);
    expect(svgRejectionReason(buf)).not.toBeNull();
    expect(validateLogoUpload("image/svg+xml", buf).ok).toBe(false);
  });

  it.each([
    ["formes simples", '<circle cx="5" cy="5" r="4" fill="#c00"/><path d="M0 0L10 10"/>'],
    ["dégradé référencé localement", '<defs><linearGradient id="g"><stop offset="0" stop-color="#fff"/></linearGradient></defs><rect fill="url(#g)" width="10" height="10"/>'],
    ["use local", '<defs><g id="a"><rect width="1" height="1"/></g></defs><use href="#a"/><use xlink:href="#a" x="3"/>'],
    ["filtre et masque locaux", '<mask id="m"/><rect mask="url(#m)" filter="url( &quot;#f&quot; )"/>'],
    ["style interne sans référence", "<style>.a{fill:#c00;stroke:#000;stroke-width:2}</style><rect class=\"a\"/>"],
    ["image raster incorporée (data URI)", '<image href="data:image/png;base64,iVBORw0KGgo=" width="1" height="1"/>'],
    ["texte et attribut data-href", '<text font-family="Arial">Institut href = beauté</text><rect data-href="x"/>'],
  ])("accepte : %s", (_label, body) => {
    expect(svgRejectionReason(svg(body))).toBeNull();
    expect(validateLogoUpload("image/svg+xml", svg(body))).toMatchObject({ ok: true, filename: "logo.svg" });
  });

  it("garde un SVG avec déclaration XML et sans DOCTYPE", () => {
    const buf = Buffer.from('<?xml version="1.0" encoding="UTF-8"?><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10"/></svg>');
    expect(svgRejectionReason(buf)).toBeNull();
  });
});
