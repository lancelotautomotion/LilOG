import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { connectTo, migrate, type Sql } from "./client";
import { costEvents, costHistory, currentCosts, recordCosts } from "./costs";
import { createLot, listLots, LotConflictError } from "./lots";
import { createManualTask, listTasks, setTaskStatus, syncAutoTasks } from "./tasks";
import type { Issue } from "@/lib/ops/tasks";
import { MIGRATIONS } from "./migrations";
import { claimPendingEvents, finishEvents, markChanged, readChangeFloors, recordRejection, recordWebhook, webhookStats } from "./sync";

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

  it("crée un lot : pièces rattachées et coûts saisis, en une fois", async () => {
    const lot = {
      label: "Friperie Lyon",
      supplier: "Dépôt",
      purchasedOn: "2026-11-02",
      totalCents: 3000,
      feesCents: 100,
      allocation: "equal" as const,
      note: null,
      items: [
        { variantId: "2", productId: "100", priceCents: 0 },
        { variantId: "7", productId: "200", priceCents: 0 },
      ],
    };
    const parts = new Map([
      ["2", 1550],
      ["7", 1550],
    ]);
    const id = await createLot(sql, lot, parts, "a@x.fr");

    const lots = await listLots(sql);
    expect(lots).toHaveLength(1);
    expect(lots[0]).toMatchObject({ id, label: "Friperie Lyon", purchasedOn: "2026-11-02", totalCents: 3000 });
    expect(lots[0].items.map((i) => i.variantId).sort()).toEqual(["2", "7"]);

    const current = await currentCosts(sql);
    expect(current.get("2")?.cents).toBe(1550);
    expect(current.get("7")?.cents).toBe(1550);
    const events = await costEvents(sql);
    expect(events.get("2")?.map((e) => e.reason)).toEqual(["saisie", "lot"]);

    /* Une pièce déjà dans un lot ne peut pas entrer dans un second, et
       rien n'est écrit. */
    await expect(createLot(sql, { ...lot, label: "Doublon" }, parts, "a@x.fr")).rejects.toBeInstanceOf(LotConflictError);
    expect(await listLots(sql)).toHaveLength(1);
    expect((await costEvents(sql)).get("7")).toHaveLength(1);
  });

  it("tient les tâches automatiques à jour sans doublon, et garde les décisions", async () => {
    const issue = (key: string, variantId: string): Issue => ({
      key,
      rule: "missing_cost",
      productId: "100",
      variantId,
      handle: "h",
      title: "Robe",
      variant: null,
      image: null,
      status: "ACTIVE",
      createdAt: 0,
      priority: 2,
      detail: null,
      cost: null,
      price: 30,
    });
    const a = issue("missing_cost:11", "11");
    const b = issue("missing_cost:12", "12");

    /* Deux rapprochements simultanés : une seule tâche par clé. */
    await Promise.all([syncAutoTasks(sql, [a, b]), syncAutoTasks(sql, [a, b])]);
    let tasks = await listTasks(sql, 0);
    expect(tasks.filter((t) => t.kind === "auto").map((t) => t.key).sort()).toEqual([a.key, b.key]);
    expect(await syncAutoTasks(sql, [a, b])).toEqual({ create: [], reopen: [], resolve: [] });

    /* b corrigé : fermée d'elle-même. a ignorée : le reste. */
    const idA = tasks.find((t) => t.key === a.key)?.id as string;
    expect(await setTaskStatus(sql, idA, "done", "a@x.fr")).toBe(false);
    expect(await setTaskStatus(sql, idA, "dismissed", "a@x.fr")).toBe(true);
    expect(await syncAutoTasks(sql, [a])).toMatchObject({ resolve: [b.key] });
    tasks = await listTasks(sql, 0);
    expect(tasks.find((t) => t.key === b.key)).toMatchObject({ status: "done", resolvedBy: "auto" });
    expect(tasks.find((t) => t.key === a.key)).toMatchObject({ status: "dismissed", resolvedBy: "a@x.fr" });

    /* b revient : rouverte, pas recréée. */
    expect(await syncAutoTasks(sql, [a, b])).toMatchObject({ create: [], reopen: [b.key] });
    expect((await listTasks(sql, 0)).find((t) => t.key === b.key)).toMatchObject({ status: "open", reopened: 1 });

    /* Tâche manuelle : créée, faite, reprise. */
    const id = await createManualTask(sql, { title: "Shooting", detail: null, priority: 1, dueOn: "2026-12-20" }, "a@x.fr");
    expect(await setTaskStatus(sql, id, "done", "a@x.fr")).toBe(true);
    expect((await listTasks(sql, 0)).find((t) => t.id === id)).toMatchObject({ status: "done", dueOn: "2026-12-20" });
    expect(await setTaskStatus(sql, id, "open", "a@x.fr")).toBe(true);
  });
  it("journalise chaque webhook une fois, regroupe leur traitement et en tire la santé", async () => {
    const ev = (eventId: string, topic: string, status: "pending" | "ignored" = "pending") => ({
      eventId,
      topic,
      triggeredAt: Date.parse("2026-12-08T10:00:00Z"),
      shop: null,
      resourceId: "8123",
      status,
    });
    expect(await webhookStats(sql)).toMatchObject({ day: 0, lastAt: null });

    expect(await recordWebhook(sql, ev("e1", "products/create"))).toBe(true);
    /* Même événement relivré par Shopify : aucun effet. */
    expect(await recordWebhook(sql, ev("e1", "products/create"))).toBe(false);
    expect(await recordWebhook(sql, ev("e2", "orders/create"))).toBe(true);
    expect(await recordWebhook(sql, ev("e3", "customers/create", "ignored"))).toBe(true);

    /* Le plancher ne recule jamais. */
    const t = new Date("2026-12-08T10:00:05Z");
    await markChanged(sql, ["catalogue", "orders"], t);
    await markChanged(sql, ["catalogue"], new Date("2026-12-08T09:00:00Z"));
    expect(await readChangeFloors(sql)).toEqual({ catalogue: t.getTime(), orders: t.getTime() });

    /* Deux instances en même temps : chaque événement n'est pris qu'une fois. */
    const [a, b] = await Promise.all([claimPendingEvents(sql), claimPendingEvents(sql)]);
    expect([...a, ...b].sort()).toEqual(["e1", "e2"]);
    expect(await claimPendingEvents(sql)).toEqual([]);
    await finishEvents(sql, ["e1"], "done", null);
    await finishEvents(sql, ["e2"], "failed", "Catalogue Shopify illisible");

    expect(await webhookStats(sql)).toMatchObject({
      day: 3,
      failed: 1,
      stuck: 0,
      lastFailure: "Catalogue Shopify illisible",
    });
    const [row] = await sql`select status, processed_at from webhook_events where event_id = 'e3'`;
    expect(row).toMatchObject({ status: "ignored", processed_at: null });

    /* Refus : compté par motif, le plus récent remonte. */
    expect((await webhookStats(sql)).rejected).toBeNull();
    await recordRejection(sql, "signature", "products/update", new Date("2026-12-08T10:01:00Z"));
    await recordRejection(sql, "signature", null, new Date("2026-12-08T10:02:00Z"));
    const [rej] = await sql`select total, last_topic from webhook_rejections where reason = 'signature'`;
    expect(rej).toMatchObject({ total: 2, last_topic: null });
    expect((await webhookStats(sql)).rejected).toEqual({
      reason: "signature",
      at: Date.parse("2026-12-08T10:02:00Z"),
      topic: null,
      detail: null,
    });
    await recordRejection(sql, "shop", "orders/create", new Date("2026-12-08T10:03:00Z"), "reçu : a.myshopify.com");
    expect((await webhookStats(sql)).rejected).toMatchObject({ reason: "shop", detail: "reçu : a.myshopify.com" });
  });
});
