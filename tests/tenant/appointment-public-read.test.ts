import { describe, expect, it, vi } from "vitest";

/** Régression Z-12 : la lecture publique d'un rendez-vous ne déclenche aucune écriture. */
const query = vi.fn(async () => ({ rows: [] as unknown[] }));
vi.mock("@/lib/db/pool", () => ({ pool: { query }, withTransaction: vi.fn() }));

describe("getAppointmentById en lecture seule", () => {
  it("n'exécute aucune requête de clôture automatique", async () => {
    const { getAppointmentById } = await import("@/lib/db/appointments");
    await getAppointmentById("apt-x", "org-x", { readOnly: true });
    const sql = query.mock.calls.map((call) => String((call as unknown[])[0])).join("\n");
    expect(sql).not.toMatch(/UPDATE\s+"Appointment"/i);
    expect(sql).not.toMatch(/INSERT\s+INTO/i);
    expect(query).toHaveBeenCalledTimes(1);
  });
});
