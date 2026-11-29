import { beforeEach, describe, expect, it, vi } from "vitest";
import { prospectNotesPosition } from "@/lib/prospects/notes-meta";

/** Carte des prospects : lecture de la position et mise en forme des points. Base simulée, données fictives. */
const h = vi.hoisted(() => ({ query: vi.fn() }));
vi.mock("@/lib/db/pool", () => ({ pool: { query: h.query } }));

import { listProspectsForMap, PROSPECT_MAP_MAX_ROWS } from "@/lib/db/prospects";

const MARKER = "[RB-VILLETEST:node/1]";
const gps = (value: string) => `${MARKER}\nGPS : ${value}`;

describe("prospectNotesPosition", () => {
  it("lit la ligne GPS du bloc importé, y compris avec des fins de ligne Windows et aux bornes", () => {
    const block = `Rappeler\n${MARKER}\nTri : Retenu\nSource : https://example.invalid/\nGPS : 34.0147324, -6.8307385\nGoogle Maps : x`;
    expect(prospectNotesPosition(block)).toEqual({ latitude: 34.0147324, longitude: -6.8307385 });
    expect(prospectNotesPosition(block.replace(/\n/g, "\r\n"))).toEqual({ latitude: 34.0147324, longitude: -6.8307385 });
    expect(prospectNotesPosition(gps("-90, 180"))).toEqual({ latitude: -90, longitude: 180 });
  });

  it("null sans marqueur, hors bornes, mal formée ou complétée par du texte", () => {
    for (const notes of [
      null,
      undefined,
      "",
      MARKER,
      "GPS : 34.0, -6.8",
      `GPS : 34.0, -6.8\n${MARKER}`,
      `${MARKER} à rappeler\nGPS : 34.0, -6.8`,
      gps("90.5, 0"),
      gps("0, 180.5"),
      gps("34,0, -6,8"),
      gps("34.0,-6.8"),
      gps("34.0, -6.8 entrée par la cour"),
      gps("abc, def"),
      // Ligne ajoutée par l'équipe sous le bloc : même règle que l'affichage des notes, elle reste une note.
      `${MARKER}\nGoogle Maps : https://www.google.com/maps/search/?api=1\nGPS : 34.0, -6.8`,
    ]) {
      expect(prospectNotesPosition(notes), String(notes)).toBeNull();
    }
  });

  it("retient la première ligne GPS valide", () => {
    expect(prospectNotesPosition(`${gps("99.0, 0")}\n${gps("1.5, 2.5")}\n${gps("3.5, 4.5")}`)).toEqual({ latitude: 1.5, longitude: 2.5 });
  });
});

describe("listProspectsForMap", () => {
  const row = (id: string, over: Record<string, unknown> = {}) => ({
    id,
    name: `Salon ${id}`,
    category: "beauty",
    status: "TO_CONTACT",
    city: null,
    phone: null,
    latitude: null,
    longitude: null,
    notes: null,
    ...over,
  });
  const answer = (total: number, candidates: number, rows: unknown[]) => {
    h.query.mockResolvedValueOnce({ rows: [{ total: String(total), candidates: String(candidates) }] });
    h.query.mockResolvedValueOnce({ rows });
  };
  beforeEach(() => h.query.mockReset());

  it("préfère les colonnes, sinon la ligne GPS, et ne renvoie jamais les notes ni un autre champ", async () => {
    answer(5, 3, [
      row("a", { latitude: 33.5, longitude: -7.5, notes: gps("1.0, 1.0"), email: "secret@example.invalid" }),
      row("b", { notes: `${gps("34.0, -6.8")}\nTexte confidentiel` }),
      row("c", { notes: gps("99.0, 0") }),
    ]);
    const result = await listProspectsForMap({});
    const base = { category: "beauty", status: "TO_CONTACT", city: null, phone: null };
    expect(result).toEqual({
      points: [
        { id: "a", name: "Salon a", ...base, latitude: 33.5, longitude: -7.5 },
        { id: "b", name: "Salon b", ...base, latitude: 34, longitude: -6.8 },
      ],
      total: 5,
      withoutPosition: 3,
      truncated: false,
    });
    expect(JSON.stringify(result)).not.toMatch(/confidentiel|secret|notes|\[RB-/);
  });

  it("requêtes SELECT paramétrées, avec ou sans filtre", async () => {
    answer(0, 0, []);
    await listProspectsForMap({});
    answer(0, 0, []);
    await listProspectsForMap({ city: "Ville'; DROP TABLE x;--", status: "CONTACTED" });

    for (const [sql] of h.query.mock.calls) {
      expect(sql.trim()).toMatch(/^SELECT /);
      expect(sql).not.toContain("DROP TABLE");
    }
    const [, noFilter, countFiltered, rowsFiltered] = h.query.mock.calls;
    expect(noFilter[0]).toMatch(/FROM "Prospect" p WHERE COALESCE/);
    expect(noFilter[1]).toEqual([PROSPECT_MAP_MAX_ROWS + 1]);
    expect(countFiltered[1]).toEqual(["Ville'; DROP TABLE x;--", "CONTACTED"]);
    expect(rowsFiltered[0]).toMatch(/p\.status = \$2 AND COALESCE[\s\S]*LIMIT \$3/);
    expect(rowsFiltered[1]).toEqual(["Ville'; DROP TABLE x;--", "CONTACTED", PROSPECT_MAP_MAX_ROWS + 1]);
  });

  it("signale la troncature sans compter les fiches non lues comme sans position", async () => {
    answer(10, 4, [row("a", { latitude: 1, longitude: 1 }), row("b", { notes: gps("x") }), row("c", { latitude: 2, longitude: 2 })]);
    const result = await listProspectsForMap({}, 2);
    expect(result.points.map((point) => point.id)).toEqual(["a"]);
    expect(result).toMatchObject({ total: 10, withoutPosition: 7, truncated: true });
  });
});
