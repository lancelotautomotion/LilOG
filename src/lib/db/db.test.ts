import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { connectTo, migrate, type Sql } from "./client";
import { costHistory, currentCosts, recordCosts } from "./costs";
import { MIGRATIONS } from "./migrations";

/* Tests contre un vrai Postgres, lancés seulement si TEST_DATABASE_URL
   désigne une base de test jetable (elle est vidée au début). */
const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)("base interne (Postgres réel)", () => {
  let sql: Sql;

  beforeAll(async () => {
    sql = connectTo(url as string);
    await sql`drop schema public cascade`;
    await sql`create schema public`;
  });
  afterAll(async () => {
    await sql?.end();
  });

  it("applique les migrations une seule fois, même lancées en parallèle", async () => {
    const other = connectTo(url as string);
    const [a, b] = await Promise.all([migrate(sql), migrate(other)]);
    await other.end();
    expect([...a, ...b].sort()).toEqual(MIGRATIONS.map((m) => m.version));
    expect(await migrate(sql)).toEqual([]);
  });

  it("enregistre les coûts en ajout seul, sans doublon", async () => {
    const e = (variantId: string, cents: number) => ({
      variantId,
      productId: "100",
      cents,
      reason: "saisie" as const,
      note: null,
    });
    expect(await recordCosts(sql, [e("1", 1200), e("2", 800)], "a@x.fr")).toEqual({ saved: 2, unchanged: 0 });
    expect(await recordCosts(sql, [e("1", 1200)], "a@x.fr")).toEqual({ saved: 0, unchanged: 1 });
    expect(await recordCosts(sql, [{ ...e("1", 1000), reason: "correction", note: "facture" }], "b@x.fr")).toEqual({
      saved: 1,
      unchanged: 0,
    });

    const current = await currentCosts(sql);
    expect(current.get("1")?.cents).toBe(1000);
    expect(current.get("2")?.cents).toBe(800);
    expect(current.has("3")).toBe(false);

    const history = await costHistory(sql, "100");
    expect(history.filter((h) => h.variantId === "1").map((h) => h.cents)).toEqual([1000, 1200]);
    expect(history[0]).toMatchObject({ reason: "correction", note: "facture", recordedBy: "b@x.fr" });
  });

  it("refuse en base ce que la validation laisserait passer par erreur", async () => {
    await expect(
      sql`insert into cost_entries (variant_id, product_id, unit_cost_cents, recorded_by) values ('1', '1', -5, 'x')`,
    ).rejects.toThrow();
    await expect(
      sql`insert into cost_entries (variant_id, product_id, unit_cost_cents, recorded_by) values ('gid', '1', 5, 'x')`,
    ).rejects.toThrow();
  });
});
