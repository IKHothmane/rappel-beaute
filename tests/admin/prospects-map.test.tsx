import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * Carte des prospects : client, résumé, fiche d'un point (DOM minimal, pas de jsdom dans le projet) et balisage
 * serveur. Données fictives. Leaflet, les clics, le zoom 0,8 et les tuiles ne sont pas couverts ici.
 */
import { buildMapPopup, mapSummary } from "@/components/admin/prospects/prospect-map-popup";
import { ProspectsMap } from "@/components/admin/prospects/prospects-map";
import {
  EMPTY_PROSPECT_FILTERS,
  NOT_YET_AVAILABLE,
  buildProspectMapQuery,
  fetchProspectMap,
  type ProspectMapPoint,
} from "@/lib/admin/prospects-client";

const point = (over: Partial<ProspectMapPoint> = {}): ProspectMapPoint => ({
  id: "p1",
  name: "Salon Exemple",
  category: "hairdresser",
  status: "TO_CONTACT",
  city: "Ville Test",
  phone: "+212600000000",
  latitude: 33.5,
  longitude: -7.6,
  ...over,
});

class FakeElement {
  className = "";
  textContent = "";
  style: Record<string, string> = {};
  attributes: Record<string, string> = {};
  children: FakeElement[] = [];
  constructor(readonly tag: string) {}
  set innerHTML(_value: string) {
    throw new Error("innerHTML interdit pour des données externes");
  }
  setAttribute(name: string, value: string) {
    this.attributes[name] = value;
  }
  appendChild(child: FakeElement) {
    this.children.push(child);
    return child;
  }
  all(): FakeElement[] {
    return [this, ...this.children.flatMap((c) => c.all())];
  }
}
const fakeDocument = { createElement: (tag: string) => new FakeElement(tag) } as unknown as Document;
const popup = (over: Partial<ProspectMapPoint> = {}) => (buildMapPopup(point(over), fakeDocument) as unknown as FakeElement).all();

describe("client de la carte (fetch simulé)", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("envoie les filtres de la liste, sans tri ni pagination", () => {
    const query = buildProspectMapQuery({
      search: " salon ",
      city: "Ville Test",
      category: "spa",
      status: "CONTACTED",
      has: "phone",
      sort: "updatedAt",
    });
    expect(Object.fromEntries(new URLSearchParams(query))).toEqual({
      search: "salon",
      city: "Ville Test",
      category: "spa",
      status: "CONTACTED",
      has: "phone",
    });
    expect(buildProspectMapQuery(EMPTY_PROSPECT_FILTERS)).toBe("");
    // Changer le tri ne change pas la requête : pas de rechargement ni de recadrage.
    expect(buildProspectMapQuery({ ...EMPTY_PROSPECT_FILTERS, sort: "city" })).toBe("");
  });

  it("appelle la route carte et écarte les points sans coordonnées exploitables", async () => {
    const body = {
      points: [point(), point({ id: "p2", latitude: 120 }), point({ id: "p3", longitude: null as unknown as number })],
      total: 5,
      withoutPosition: 2,
      truncated: false,
    };
    const fetchMock = vi.fn(async () => new Response(JSON.stringify(body), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const result = await fetchProspectMap("city=Ville+Test");
    expect(result.points.map((p) => p.id)).toEqual(["p1"]);
    expect(result).toMatchObject({ total: 5, withoutPosition: 2, truncated: false });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/admin/prospects/map/?city=Ville+Test");
    expect(init).toMatchObject({ method: "GET", credentials: "include", cache: "no-store" });
  });

  it("route absente ou réponse inattendue : erreur claire", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("<html></html>", { status: 404 })));
    await expect(fetchProspectMap("")).rejects.toMatchObject({ status: 404, message: NOT_YET_AVAILABLE });
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 200 })));
    await expect(fetchProspectMap("")).rejects.toMatchObject({ message: "Réponse du serveur illisible." });
  });
});

describe("carte des prospects", () => {
  it("résume les points et les fiches sans position", () => {
    expect(mapSummary({ points: [point(), point({ id: "p2" })], withoutPosition: 1, truncated: false })).toBe(
      "2 points · 1 fiche sans position",
    );
    expect(mapSummary({ points: [point()], withoutPosition: 3, truncated: true })).toBe("1 point · au moins 3 fiches sans position");
  });

  it("fiche d'un point : texte brut pour les données externes, liens tel: et WhatsApp sûrs", () => {
    const hostile = '<img src=x onerror="alert(1)">';
    const nodes = popup({ name: hostile, city: "<script>alert(2)</script>" });
    expect(nodes.map((n) => n.textContent)).toContain(hostile);
    expect(nodes.some((n) => n.textContent.includes("<script>alert(2)</script>"))).toBe(true);
    expect(nodes.some((n) => n.tag === "img" || n.tag === "script")).toBe(false);
    const links = nodes.filter((n) => n.tag === "a");
    expect(links.map((a) => a.attributes.href)).toEqual(["tel:+212600000000", "https://wa.me/212600000000"]);
    expect(links[1].attributes).toMatchObject({ target: "_blank", rel: "noopener noreferrer" });
    expect(nodes.map((n) => n.textContent)).toEqual(expect.arrayContaining(["À contacter", "WhatsApp"]));
  });

  it("fiche d'un point : sans lien si le téléphone est absent ou inexploitable", () => {
    expect(popup({ phone: null }).filter((n) => n.tag === "a")).toEqual([]);
    const nodes = popup({ phone: "javascript:1" });
    expect(nodes.filter((n) => n.tag === "a")).toEqual([]);
    expect(nodes.map((n) => n.textContent)).toContain("javascript:1");
  });

  it("rendu serveur sans charger Leaflet : légende, état de chargement et contexte d'empilement isolé", () => {
    const html = renderToStaticMarkup(
      <ProspectsMap filters={EMPTY_PROSPECT_FILTERS} reloadKey={0} viewportRef={{ current: null }} onReset={() => {}} />,
    );
    expect(html).toContain('aria-label="Légende des statuts"');
    expect(html).toContain("Chargement de la carte");
    expect(html).toContain("isolate");
    expect(html).toContain('aria-label="Carte interactive des prospects"');
  });
});
