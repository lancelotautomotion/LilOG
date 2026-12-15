import "server-only";
import { bucketIndex, type Period } from "@/lib/dashboard/periods";
import { storeConfigured } from "@/lib/dashboard/redis";
import {
  pingStore,
  readErrors,
  readTraffic,
  readVitals,
  type DayCounters,
  type TrafficData,
} from "@/lib/dashboard/traffic-store";
import {
  ShopifyDataError,
  adminConfigured,
  fetchAbandoned,
  fetchCatalogue,
  fetchOrders,
  probeAdmin,
  probeStorefront,
  type AbandonedCheckout,
  type CatalogueProduct,
  type OrderRow,
} from "@/lib/dashboard/shopify-data";
import { CHANNELS, CHANNEL_LABELS, isChannel, type Channel } from "@/lib/dashboard/sources";
import { loadCostBook, salesOf } from "@/lib/admin/sales";
import { summarizeSales, type SaleLine } from "@/lib/ops/finance";
import { currentCost } from "@/lib/ops/cost-timeline";
import { dormantStock } from "@/lib/ops/dormant";
import { stockLines } from "@/lib/ops/inventory";
import { webhookCheck } from "@/lib/ops/webhooks";
import { db, dbConfigured } from "@/lib/db/client";
import { webhookStats } from "@/lib/db/sync";
import { DB_OFF_NOTICE } from "@/lib/admin/internal-costs";
import { webhookSecrets } from "@/lib/shopify/webhook-secrets";
import type {
  Acquisition,
  CartIntel,
  ChannelRow,
  Customers,
  DashboardPayload,
  Funnel,
  Health,
  HealthCheck,
  Kpis,
  Metric,
  ProductStat,
  ProductsData,
  Radar,
  Ratio,
  SectionKey,
  SectionState,
} from "@/lib/dashboard/types";
import { SECTION_KEYS } from "@/lib/dashboard/types";

/* ══════════════════════════════════════════════════════════════
   BUILD.EXE — assemble le tableau de bord à partir des sources

   Deux sources, lues en parallèle, chacune pouvant manquer :
     • Shopify Admin : commandes, catalogue, paniers abandonnés ;
     • Redis (mesure first-party) : sessions, entonnoir, sources.
   Chaque section dit ce qu'elle a pu calculer. Aucune valeur n'est
   inventée : ce qui manque vaut null et s'affiche « — ».
   ══════════════════════════════════════════════════════════════ */

const DAY_MS = 86_400_000;
const HOURLY_FIELDS = new Set(["ses", "product", "cart", "checkout", "pv"]);
const PAYMENT_ISSUES = new Set(["PENDING", "PARTIALLY_PAID", "VOIDED", "EXPIRED", "AUTHORIZED"]);

const pad = (n: number) => String(n).padStart(2, "0");
const round2 = (n: number) => Math.round(n * 100) / 100;
const ratio = (a: number, b: number): number | null => (b > 0 ? a / b : null);
const clamp01 = (n: number | null) => (n === null ? null : Math.min(1, Math.max(0, n)));

type Settled<T> = { ok: true; value: T } | { ok: false; error: unknown } | null;

async function settle<T>(p: Promise<T> | null): Promise<Settled<T>> {
  if (!p) return null;
  try {
    return { ok: true, value: await p };
  } catch (error) {
    return { ok: false, error };
  }
}

function errorMessage(err: unknown): string {
  if (err instanceof ShopifyDataError) return err.message;
  const msg = err instanceof Error ? err.message : String(err);
  return msg.length > 220 ? msg.slice(0, 220) + "…" : msg;
}

/** Aller-retour vers la base interne, connexion établie. */
async function pingDb(): Promise<number> {
  const sql = await db();
  const t0 = Date.now();
  await sql`select 1`;
  return Date.now() - t0;
}

const SHOPIFY_OFF = "Accès Admin Shopify non configuré : SHOPIFY_ADMIN_CLIENT_ID et SHOPIFY_ADMIN_CLIENT_SECRET dans Vercel.";
const TRAFFIC_OFF =
  "Mesure first-party non configurée : ajouter Upstash Redis depuis Vercel (Storage), puis redéployer.";

/* ── Mesure first-party : totaux et courbes ───────────────────────────── */

function dayValue(t: TrafficData, day: string, field: string, cutoffHour = 24): number {
  const c: DayCounters = t.days.get(day) ?? {};
  if (cutoffHour < 24 && HOURLY_FIELDS.has(field)) {
    let s = 0;
    for (let h = 0; h < cutoffHour; h++) s += c[`${field}@${pad(h)}`] ?? 0;
    return s;
  }
  return c[field] ?? 0;
}

function trafficTotal(t: TrafficData, p: Period, field: string, prev: boolean): number {
  const days = prev ? p.prevDays : p.days;
  return days.reduce(
    (sum, d, i) => sum + dayValue(t, d, field, prev && i === days.length - 1 ? p.prevCutoffHour : 24),
    0,
  );
}

function trafficSeries(t: TrafficData, p: Period, field: string, prev: boolean): number[] {
  if (p.granularity === "hour") {
    const c = t.days.get(prev ? p.prevDays[0] : p.days[0]) ?? {};
    const n = (prev ? p.prevBuckets : p.buckets).length;
    return Array.from({ length: n }, (_, h) => c[`${field}@${pad(h)}`] ?? 0);
  }
  const days = prev ? p.prevDays : p.days;
  return days.map((d, i) => dayValue(t, d, field, prev && i === days.length - 1 ? p.prevCutoffHour : 24));
}

/** Le jour coupé « à la même heure » de la période précédente a-t-il le
    détail horaire de ce champ ? Les pages vues ne sont comptées heure par
    heure que depuis le 7 déc. 2026 : sans ce détail, la comparaison
    opposerait une journée entière à une journée entamée. */
function cutDayComparable(t: TrafficData, p: Period, field: string): boolean {
  if (p.prevCutoffHour >= 24 || p.prevDays.length === 0) return true;
  const c: DayCounters = t.days.get(p.prevDays[p.prevDays.length - 1]) ?? {};
  return !c[field] || Object.keys(c).some((k) => k.startsWith(`${field}@`));
}

/** La mesure existait-elle déjà sur la période précédente ? Sinon, pas de comparaison. */
function prevHasData(t: TrafficData, p: Period): boolean {
  return p.prevDays.some((d) => Object.keys(t.days.get(d) ?? {}).length > 0);
}

function trafficMetric(t: TrafficData, p: Period, field: string): Metric {
  const comparable = prevHasData(t, p);
  return {
    value: trafficTotal(t, p, field, false),
    prev: comparable ? trafficTotal(t, p, field, true) : null,
    series: trafficSeries(t, p, field, false),
    prevSeries: comparable ? trafficSeries(t, p, field, true) : [],
  };
}

/* ── Commandes : totaux et courbes ────────────────────────────────────── */

function orderSeries(rows: OrderRow[], p: Period, prev: boolean, fn: (o: OrderRow) => number): number[] {
  const out = new Array((prev ? p.prevBuckets : p.buckets).length).fill(0);
  for (const o of rows) {
    const i = bucketIndex(p, o.createdAt, prev);
    if (i >= 0 && i < out.length) out[i] += fn(o);
  }
  return out.map(round2);
}

function orderMetric(cur: OrderRow[], prev: OrderRow[], p: Period, fn: (o: OrderRow) => number): Metric {
  return {
    value: round2(cur.reduce((s, o) => s + fn(o), 0)),
    prev: round2(prev.reduce((s, o) => s + fn(o), 0)),
    series: orderSeries(cur, p, false, fn),
    prevSeries: orderSeries(prev, p, true, fn),
  };
}

function divideMetric(a: Metric, b: Metric): Metric {
  const div = (x: number | null, y: number | null) => (x !== null && y ? round2(x / y) : null);
  const divS = (xs: number[], ys: number[]) => xs.map((x, i) => (ys[i] ? x / ys[i] : 0));
  return {
    value: div(a.value, b.value),
    prev: div(a.prev, b.prev),
    series: divS(a.series, b.series),
    prevSeries: divS(a.prevSeries, b.prevSeries),
  };
}

/* ── Catalogue ────────────────────────────────────────────────────────── */

interface CatalogueIndex {
  byHandle: Map<string, CatalogueProduct>;
  handleOfVariant: Map<string, string>;
}

function indexCatalogue(products: CatalogueProduct[]): CatalogueIndex {
  const byHandle = new Map<string, CatalogueProduct>();
  const handleOfVariant = new Map<string, string>();
  for (const p of products) {
    byHandle.set(p.handle, p);
    for (const v of p.variants) handleOfVariant.set(v.id, p.handle);
  }
  return { byHandle, handleOfVariant };
}

function isAvailable(p: CatalogueProduct): boolean {
  if (p.status !== "ACTIVE") return false;
  return p.tracksInventory ? (p.totalInventory ?? 0) > 0 : true;
}

/** Clé produit d'une ligne de commande : le handle, ou le titre si la fiche a disparu. */
function lineKey(variantId: string | null, title: string, idx: CatalogueIndex | null): string {
  return (variantId && idx?.handleOfVariant.get(variantId)) || `#${title}`;
}

function salesByProduct(orders: OrderRow[], idx: CatalogueIndex | null) {
  const units = new Map<string, number>();
  const revenue = new Map<string, number>();
  const titles = new Map<string, string>();
  for (const o of orders) {
    for (const l of o.lines) {
      const k = lineKey(l.variantId, l.title, idx);
      units.set(k, (units.get(k) ?? 0) + l.quantity);
      revenue.set(k, (revenue.get(k) ?? 0) + l.revenue);
      titles.set(k, l.title);
    }
  }
  return { units, revenue, titles };
}

/* ── Marge ────────────────────────────────────────────────────────────
   Calculée par le moteur du module Finance (`salesOf`) : coûts d'achat
   de la base interne, datés, remboursements et retours compris. Une
   seule marge dans toute la console. */

function marginSeries(lines: SaleLine[], p: Period, prev: boolean): number[] {
  const out = new Array((prev ? p.prevBuckets : p.buckets).length).fill(0);
  for (const l of lines) {
    if (l.marginCents === null) continue;
    const i = bucketIndex(p, l.createdAt, prev);
    if (i >= 0 && i < out.length) out[i] += l.marginCents;
  }
  return out.map((c) => c / 100);
}

/* ══════════════════════════════════════════════════════════════════════ */

/**
 * `sections` : ce que la page affiche. Seules les sources nécessaires sont
 * interrogées (une page Clientes ne lit ni Redis ni les paniers
 * abandonnés). Absent : tout, comme avant le découpage en modules.
 */
export async function buildDashboard(
  period: Period,
  fresh = false,
  sections?: ReadonlySet<SectionKey>,
): Promise<DashboardPayload> {
  const now = Date.now();
  const shopifyOn = adminConfigured();
  const trafficOn = storeConfigured();
  const last30Start = now - 30 * DAY_MS;

  const want = (k: SectionKey) => !sections || sections.has(k);
  const needTraffic = trafficOn && (["kpis", "funnel", "cart", "products", "acquisition"] as const).some(want);
  const needOrders = shopifyOn && SECTION_KEYS.some(want);
  const needCatalogue = shopifyOn && (want("kpis") || want("cart") || want("products") || want("health"));
  const needHealth = want("health");

  const dbOn = dbConfigured();
  const [
    trafficR,
    ordersR,
    catalogueR,
    abandonedR,
    vitalsR,
    errorsR,
    adminPing,
    storefrontPing,
    storePing,
    bookR,
    dbPing,
    hooksR,
  ] = await Promise.all([
      settle(needTraffic ? readTraffic(period) : null),
      settle(needOrders ? fetchOrders(Math.min(period.prevStart, last30Start), Math.max(period.end, now), fresh) : null),
      settle(needCatalogue ? fetchCatalogue(fresh) : null),
      settle(shopifyOn && want("cart") ? fetchAbandoned(period.prevStart, period.end, fresh) : null),
      settle(trafficOn && needHealth ? readVitals() : null),
      settle(trafficOn && needHealth ? readErrors() : null),
      settle(shopifyOn && needHealth ? probeAdmin() : null),
      settle(needHealth ? probeStorefront() : null),
      settle(trafficOn && needHealth ? pingStore() : null),
      settle(shopifyOn && (want("kpis") || want("products")) ? loadCostBook() : null),
      settle(dbOn && needHealth ? pingDb() : null),
      settle(dbOn && needHealth ? db().then(webhookStats) : null),
    ]);

  const traffic = trafficR?.ok ? trafficR.value : null;
  const ordersData = ordersR?.ok ? ordersR.value : null;
  const catalogue = catalogueR?.ok ? catalogueR.value : null;
  const abandoned = abandonedR?.ok ? abandonedR.value : null;
  const idx = catalogue ? indexCatalogue(catalogue.products) : null;

  const notices: string[] = [];
  if (ordersData?.truncated) notices.push("Plus de 3 000 commandes sur la fenêtre : les totaux sont tronqués.");
  if (catalogue?.truncated) notices.push("Catalogue de plus de 5 000 fiches : le radar n'en voit qu'une partie.");
  if (needOrders && period.prevStart < now - 60 * DAY_MS) {
    notices.push(
      "Au-delà de 60 jours, Shopify ne renvoie les commandes qu'avec la portée read_all_orders : sans elle, les périodes anciennes paraissent vides.",
    );
  }
  if (!trafficOn && (["kpis", "funnel", "cart", "products", "acquisition"] as const).some(want)) notices.push(TRAFFIC_OFF);

  const all = ordersData?.orders ?? [];
  const inWindow = (o: OrderRow, a: number, b: number) => o.createdAt >= a && o.createdAt < b;
  const cur = all.filter((o) => !o.cancelled && inWindow(o, period.start, period.end));
  const prev = all.filter((o) => !o.cancelled && inWindow(o, period.prevStart, period.prevEnd));
  const last30 = all.filter((o) => !o.cancelled && o.createdAt >= last30Start);
  const currency = all[0]?.currency ?? "EUR";

  const shopifyState = <T,>(build: () => T): SectionState<T> => {
    if (!shopifyOn) return { status: "unconfigured", message: SHOPIFY_OFF };
    if (ordersR && !ordersR.ok) return { status: "error", message: errorMessage(ordersR.error) };
    return { status: "ok", data: build() };
  };

  /* Marge : seulement si au moins un coût d'achat a été saisi. */
  const book = bookR?.ok ? bookR.value : null;
  let sales: { cur: SaleLine[]; prev: SaleLine[] } | null = null;
  if (want("kpis") && book && book.timelines.size > 0 && ordersData) {
    const read = await salesOf([...cur, ...prev], catalogue?.products ?? null, book, fresh);
    notices.push(...read.notices);
    sales = {
      cur: read.lines.filter((l) => l.createdAt >= period.start && l.createdAt < period.end),
      prev: read.lines.filter((l) => l.createdAt >= period.prevStart && l.createdAt < period.prevEnd),
    };
  } else if (book?.status === "error" && book.notice) notices.push(book.notice);

  const sessions = traffic ? trafficMetric(traffic, period, "ses") : null;
  const ordersMetric = orderMetric(cur, prev, period, () => 1);

  /* ── KPI North Star ── */
  const kpis = shopifyState<Kpis>(() => {
    const gross = orderMetric(cur, prev, period, (o) => o.total + o.discounts);
    const net = orderMetric(cur, prev, period, (o) => o.total - o.refunded);
    const paid = orderMetric(cur, prev, period, (o) => o.total);
    const netPayment = orderMetric(cur, prev, period, (o) => o.netPayment);

    let margin: Kpis["margin"] = null;
    if (sales) {
      const m = summarizeSales(sales.cur);
      const mp = summarizeSales(sales.prev);
      margin = {
        value: m.margin,
        prev: mp.margin,
        series: marginSeries(sales.cur, period, false),
        prevSeries: marginSeries(sales.prev, period, true),
        coverage: m.costCoverage ?? 0,
      };
    }

    return {
      grossRevenue: gross,
      netRevenue: net,
      orders: ordersMetric,
      aov: divideMetric(paid, ordersMetric),
      sessions,
      conversion: sessions
        ? {
            value: ratio(ordersMetric.value ?? 0, sessions.value ?? 0),
            prev: sessions.prev !== null ? ratio(ordersMetric.prev ?? 0, sessions.prev) : null,
            series: ordersMetric.series.map((o, i) => (sessions.series[i] ? o / sessions.series[i] : 0)),
            prevSeries: ordersMetric.prevSeries.map((o, i) => (sessions.prevSeries[i] ? o / sessions.prevSeries[i] : 0)),
          }
        : null,
      margin,
      netPayment,
      discounts: round2(cur.reduce((s, o) => s + o.discounts, 0)),
      refunds: round2(cur.reduce((s, o) => s + o.refunded, 0)),
    };
  });

  /* ── Entonnoir ── */
  let funnel: SectionState<Funnel>;
  if (!trafficOn) funnel = { status: "unconfigured", message: TRAFFIC_OFF };
  else if (!traffic) funnel = { status: "error", message: errorMessage(trafficR && !trafficR.ok ? trafficR.error : "") };
  else {
    const comparable = prevHasData(traffic, period);
    const step = (field: string) => ({
      value: trafficTotal(traffic, period, field, false),
      prev: comparable ? trafficTotal(traffic, period, field, true) : null,
    });
    const ordersOk = shopifyOn && ordersR?.ok;
    funnel = {
      status: "ok",
      data: {
        pageViews: {
          value: trafficTotal(traffic, period, "pv", false),
          prev: comparable && cutDayComparable(traffic, period, "pv") ? trafficTotal(traffic, period, "pv", true) : null,
        },
        steps: [
          { key: "sessions", label: "Visites", ...step("ses") },
          { key: "product", label: "Vues produit", ...step("product") },
          { key: "cart", label: "Ajouts au panier", ...step("cart") },
          { key: "checkout", label: "Début de paiement", ...step("checkout") },
          {
            key: "orders",
            label: "Commandes payées",
            value: ordersOk ? cur.length : null,
            prev: ordersOk && comparable ? prev.length : null,
          },
        ],
      },
      ...(ordersOk ? {} : { notes: ["Commandes indisponibles : " + (shopifyOn ? "Shopify n'a pas répondu." : SHOPIFY_OFF)] }),
    };
  }

  /* ── Intelligence panier ── */
  const curSales = salesByProduct(cur, idx);
  const cart = ((): SectionState<CartIntel> => {
    if (!shopifyOn && !trafficOn) return { status: "unconfigured", message: SHOPIFY_OFF };
    const ordersOk = shopifyOn && !!ordersR?.ok;
    const notes: string[] = [];
    const comparable = traffic ? prevHasData(traffic, period) : false;
    const t = (field: string, prevP: boolean) => (traffic ? trafficTotal(traffic, period, field, prevP) : 0);

    const abandonRate = (stage: string, prevP: boolean): number | null => {
      if (!traffic || !ordersOk || (prevP && !comparable)) return null;
      const base = t(stage, prevP);
      return base > 0 ? clamp01(1 - (prevP ? prev.length : cur.length) / base) : null;
    };

    let abandonedBlock: CartIntel["abandoned"] = null;
    if (abandoned) {
      const inCur = abandoned.filter((a: AbandonedCheckout) => a.createdAt >= period.start && a.createdAt < period.end);
      const inPrev = abandoned.filter((a) => a.createdAt >= period.prevStart && a.createdAt < period.prevEnd);
      const open = inCur.filter((a) => !a.completed);
      abandonedBlock = {
        count: open.length,
        value: round2(open.reduce((s, a) => s + a.total, 0)),
        recovered: inCur.length - open.length,
        prevValue: round2(inPrev.filter((a) => !a.completed).reduce((s, a) => s + a.total, 0)),
      };
    } else if (shopifyOn) {
      notes.push(
        "Paniers abandonnés indisponibles : " + (abandonedR && !abandonedR.ok ? errorMessage(abandonedR.error) : "pas de réponse."),
      );
    }

    const units = (rows: OrderRow[]) => rows.reduce((s, o) => s + o.lines.reduce((u, l) => u + l.quantity, 0), 0);

    let discounts: CartIntel["discounts"] = null;
    if (ordersOk) {
      const codes = new Map<string, { orders: number; revenue: number }>();
      for (const o of cur) {
        for (const c of new Set(o.codes.map((x) => x.toUpperCase()))) {
          const e = codes.get(c) ?? { orders: 0, revenue: 0 };
          e.orders += 1;
          e.revenue += o.total;
          codes.set(c, e);
        }
      }
      discounts = {
        share: {
          value: ratio(cur.filter((o) => o.codes.length).length, cur.length),
          prev: ratio(prev.filter((o) => o.codes.length).length, prev.length),
        },
        total: round2(cur.reduce((s, o) => s + o.discounts, 0)),
        codes: [...codes.entries()]
          .map(([code, v]) => ({ code, orders: v.orders, revenue: round2(v.revenue) }))
          .sort((a, b) => b.orders - a.orders)
          .slice(0, 8),
      };
    }

    let addedNotBought: CartIntel["addedNotBought"] = null;
    if (traffic) {
      addedNotBought = [...traffic.adds.entries()]
        .filter(([h]) => !(curSales.units.get(h) ?? 0))
        .sort((a, b) => b[1] - a[1])
        .slice(0, 10)
        .map(([handle, adds]) => {
          const p = idx?.byHandle.get(handle);
          return {
            handle,
            title: p?.title ?? handle,
            image: p?.image ?? null,
            price: p?.price ?? null,
            available: p ? isAvailable(p) : false,
            inventory: p?.totalInventory ?? null,
            adds,
            views: traffic.views.get(handle) ?? 0,
          };
        });
    } else if (!trafficOn) {
      notes.push(TRAFFIC_OFF);
    }

    return {
      status: "ok",
      data: {
        addToCartRate: {
          value: traffic ? ratio(t("cart", false), t("ses", false)) : null,
          prev: traffic && comparable ? ratio(t("cart", true), t("ses", true)) : null,
        },
        cartAbandonment: { value: abandonRate("cart", false), prev: abandonRate("cart", true) },
        checkoutAbandonment: { value: abandonRate("checkout", false), prev: abandonRate("checkout", true) },
        abandoned: abandonedBlock,
        upt: {
          value: ordersOk ? ratio(units(cur), cur.length) : null,
          prev: ordersOk ? ratio(units(prev), prev.length) : null,
        },
        addedNotBought,
        discounts,
      },
      ...(notes.length ? { notes } : {}),
    };
  })();

  /* ── Catalogue & radar ── */
  const products = ((): SectionState<ProductsData> => {
    if (!shopifyOn && !trafficOn) return { status: "unconfigured", message: SHOPIFY_OFF };
    if (shopifyOn && catalogueR && !catalogueR.ok && !traffic) {
      return { status: "error", message: errorMessage(catalogueR.error) };
    }
    const notes: string[] = [];
    if (catalogueR && !catalogueR.ok) notes.push("Catalogue Shopify indisponible : " + errorMessage(catalogueR.error));
    if (catalogue && !catalogue.costs) {
      notes.push("Stock par variante illisible (portée read_inventory manquante) : quantités lues au niveau de la fiche.");
    }

    const views = traffic?.views ?? new Map<string, number>();
    const adds = traffic?.adds ?? new Map<string, number>();
    const units30 = salesByProduct(last30, idx).units;

    const stat = (key: string): ProductStat => {
      const p = idx?.byHandle.get(key);
      const v = views.get(key) ?? 0;
      const u = curSales.units.get(key) ?? 0;
      return {
        handle: key,
        title: p?.title ?? curSales.titles.get(key) ?? key.replace(/^#/, ""),
        image: p?.image ?? null,
        price: p?.price ?? null,
        available: p ? isAvailable(p) : false,
        inventory: p?.tracksInventory ? (p.totalInventory ?? null) : null,
        views: v,
        adds: adds.get(key) ?? 0,
        units: u,
        revenue: round2(curSales.revenue.get(key) ?? 0),
        conversion: v > 0 ? u / v : null,
        addRate: v > 0 ? (adds.get(key) ?? 0) / v : null,
      };
    };

    const keys = new Set<string>([...views.keys(), ...adds.keys(), ...curSales.units.keys()]);
    const rows = [...keys]
      .map(stat)
      .sort((a, b) => b.revenue - a.revenue || b.views - a.views || b.adds - a.adds)
      .slice(0, 300);

    /* Radar : seuils relatifs au site, pas absolus — une boutique de
       pièces uniques n'a pas les volumes d'une marque. */
    const live = rows.filter((r) => r.available);
    const viewed = live.filter((r) => r.views > 0).map((r) => r.views).sort((a, b) => a - b);
    const quantile = (q: number) => (viewed.length ? viewed[Math.floor((viewed.length - 1) * q)] : 0);
    const median = quantile(0.5);
    const p75 = quantile(0.75);
    const totalViews = [...views.values()].reduce((s, n) => s + n, 0);
    const totalAdds = [...adds.values()].reduce((s, n) => s + n, 0);
    const siteAddRate = totalViews > 0 ? totalAdds / totalViews : 0;

    const gems = live
      .filter((r) => r.views >= 3 && r.views <= Math.max(median, 3) && (r.addRate ?? 0) >= Math.max(0.15, 2 * siteAddRate))
      .sort((a, b) => (b.addRate ?? 0) - (a.addRate ?? 0))
      .slice(0, 6);
    const leaks = live
      .filter((r) => r.views >= Math.max(10, p75) && r.adds === 0 && r.units === 0)
      .sort((a, b) => b.views - a.views)
      .slice(0, 6);
    const hot = live
      .filter((r) => r.adds >= 2 && r.inventory !== null && r.inventory <= 1)
      .sort((a, b) => b.adds - a.adds)
      .slice(0, 6);

    const catalogueList = catalogue?.products ?? [];
    const lowStock = catalogueList
      .filter((p) => isAvailable(p) && p.tracksInventory && (p.totalInventory ?? 0) <= 3 && (units30.get(p.handle) ?? 0) > 0)
      .map((p) => {
        const sold = units30.get(p.handle) ?? 0;
        return {
          ...stat(p.handle),
          unitsLast30: sold,
          daysOfCover: sold > 0 ? Math.round(((p.totalInventory ?? 0) / sold) * 30) : null,
        };
      })
      .sort((a, b) => (a.daysOfCover ?? 999) - (b.daysOfCover ?? 999))
      .slice(0, 6);

    /* Stock dormant : règle pure (`@/lib/ops/dormant`), valorisée au prix
       et au coût d'achat saisi. Les vues ne servent que sur 30 jours. */
    const costOf = (variantId: string) => {
      const c = currentCost(book?.timelines.get(variantId) ?? null);
      return c === null ? null : c / 100;
    };
    const dormant = dormantStock(stockLines(catalogueList, { now, costOf }), {
      now,
      soldRecently: (handle) => (units30.get(handle) ?? 0) > 0,
      views: traffic && period.key === "30d" ? views : null,
    });

    const radar: Radar = {
      gems,
      leaks,
      hot,
      lowStock,
      dormant: { ...dormant, pieces: dormant.pieces.slice(0, 8) },
      dormantCosts: book?.status === "ok",
    };

    if (!traffic) notes.push("Vues et ajouts au panier indisponibles sans mesure first-party : classement par CA seulement.");
    return { status: "ok", data: { rows, trafficAvailable: !!traffic, radar }, ...(notes.length ? { notes } : {}) };
  })();

  /* ── Acquisition ── */
  const acquisition = ((): SectionState<Acquisition> => {
    const ordersOk = shopifyOn && !!ordersR?.ok;
    if (!traffic && !ordersOk) {
      if (!trafficOn && !shopifyOn) return { status: "unconfigured", message: TRAFFIC_OFF };
      return {
        status: "error",
        message: errorMessage(trafficR && !trafficR.ok ? trafficR.error : ordersR && !ordersR.ok ? ordersR.error : TRAFFIC_OFF),
      };
    }
    const byChannel = new Map<Channel, { orders: number; revenue: number }>();
    let attributed = 0;
    for (const o of cur) {
      const ch = o.source?.split(":")[0];
      if (!isChannel(ch)) continue;
      attributed += 1;
      const e = byChannel.get(ch) ?? { orders: 0, revenue: 0 };
      e.orders += 1;
      e.revenue += o.total;
      byChannel.set(ch, e);
    }
    const comparable = traffic ? prevHasData(traffic, period) : false;
    const channels: ChannelRow[] = CHANNELS.map((ch) => {
      const t = (field: string, prevP = false) => (traffic ? trafficTotal(traffic, period, `src:${ch}:${field}`, prevP) : 0);
      return {
        channel: ch,
        label: CHANNEL_LABELS[ch],
        sessions: t("ses"),
        prevSessions: comparable ? t("ses", true) : 0,
        productSessions: t("product"),
        cartSessions: t("cart"),
        checkoutSessions: t("checkout"),
        orders: byChannel.get(ch)?.orders ?? 0,
        revenue: round2(byChannel.get(ch)?.revenue ?? 0),
      };
    }).sort((a, b) => b.sessions - a.sessions || b.revenue - a.revenue);

    const notes: string[] = [];
    if (!traffic) notes.push(trafficOn ? "Mesure first-party indisponible." : TRAFFIC_OFF);
    return {
      status: "ok",
      data: {
        channels,
        details: traffic?.sourceDetails ?? [],
        attributedOrders: attributed,
        totalOrders: cur.length,
        trafficAvailable: !!traffic,
      },
      ...(notes.length ? { notes } : {}),
    };
  })();

  /* ── Clients ── */
  const customers = shopifyState<Customers>(() => {
    const summarize = (rows: OrderRow[]) => {
      const byCustomer = new Map<string, { first: boolean; count: number; spent: number }>();
      for (const o of rows) {
        if (!o.customerId) continue;
        const e = byCustomer.get(o.customerId) ?? { first: false, count: o.customerOrderCount, spent: o.customerSpent };
        e.first ||= o.firstOrder === true;
        byCustomer.set(o.customerId, e);
      }
      return byCustomer;
    };
    const c = summarize(cur);
    const pc = summarize(prev);
    const list = [...c.values()];
    const repeat = (m: Map<string, { count: number }>) =>
      ratio([...m.values()].filter((x) => x.count >= 2).length, m.size);
    return {
      customers: c.size,
      newCustomers: list.filter((x) => x.first).length,
      returningCustomers: list.filter((x) => !x.first).length,
      newRevenue: round2(cur.filter((o) => o.firstOrder === true).reduce((s, o) => s + o.total, 0)),
      returningRevenue: round2(cur.filter((o) => o.firstOrder === false).reduce((s, o) => s + o.total, 0)),
      repeatRate: { value: repeat(c), prev: repeat(pc) },
      avgLtv: list.length ? round2(list.reduce((s, x) => s + x.spent, 0) / list.length) : null,
      avgOrdersPerCustomer: list.length ? round2(list.reduce((s, x) => s + x.count, 0) / list.length) : null,
    };
  });

  /* ── Santé technique ── */
  const check = (
    key: string,
    label: string,
    configured: boolean,
    r: Settled<number>,
    offDetail: string,
    slowMs: number,
  ): HealthCheck => {
    if (!configured) return { key, label, status: "off", detail: offDetail };
    if (!r || !r.ok) return { key, label, status: "down", detail: errorMessage(r && !r.ok ? r.error : "pas de réponse") };
    return {
      key,
      label,
      status: r.value > slowMs ? "warn" : "ok",
      latencyMs: r.value,
      detail: r.value > slowMs ? "Réponse lente" : "Opérationnel",
    };
  };

  const lastProductAt = catalogue?.products.reduce((m, p) => Math.max(m, p.createdAt), 0) || null;
  const lastOrderAt = all.reduce((m, o) => Math.max(m, o.createdAt), 0) || null;
  const daysAgo = (ms: number) => Math.floor((now - ms) / DAY_MS);

  const checks: HealthCheck[] = [
    check("storefront", "Shopify Storefront API (vitrine, panier)", true, storefrontPing, "", 1200),
    check("admin", "Shopify Admin API (commandes, stock)", shopifyOn, adminPing, SHOPIFY_OFF, 1500),
    check("redis", "Stockage mesure first-party (Redis)", trafficOn, storePing, TRAFFIC_OFF, 400),
    check("db", "Base interne (coûts, lots, tâches)", dbOn, dbPing, DB_OFF_NOTICE, 800),
    {
      key: "ga",
      label: "Google Analytics 4",
      status: process.env.NEXT_PUBLIC_GA_ID ? "ok" : "off",
      detail: process.env.NEXT_PUBLIC_GA_ID ? "Balise configurée (après consentement)" : "NEXT_PUBLIC_GA_ID absent",
    },
    {
      key: "sync",
      label: "Synchronisation Shopify → console",
      status: shopifyOn && ordersR?.ok ? "ok" : shopifyOn ? "down" : "off",
      detail:
        "Lecture directe de Shopify, sans copie à resynchroniser : cache de 60 s (commandes) et de 10 min (catalogue), " +
        "périmé dès qu'un webhook signale un changement. Coûts, lots et tâches vivent dans la base interne : " +
        "Shopify ne les écrase jamais." +
        (lastOrderAt ? ` Dernière commande il y a ${daysAgo(lastOrderAt)} j.` : ""),
    },
    {
      key: "webhooks",
      label: "Webhooks Shopify (fiches, commandes, remboursements)",
      ...webhookCheck(
        {
          secret: webhookSecrets().length > 0,
          db: dbOn,
          stats: hooksR?.ok ? hooksR.value : null,
          error: hooksR ? !hooksR.ok : false,
          legacyToken: Boolean(process.env.SHOPIFY_ADMIN_ACCESS_TOKEN),
        },
        now,
      ),
    },
  ];
  if (lastProductAt) {
    const age = daysAgo(lastProductAt);
    checks.push({
      key: "catalogue",
      label: "Mise en ligne de nouvelles pièces (pipeline n8n)",
      status: age > 14 ? "warn" : "ok",
      detail: age === 0 ? "Dernière fiche créée aujourd'hui" : `Dernière fiche créée il y a ${age} j`,
    });
  }

  const health: Health = {
    checks,
    vitals: vitalsR?.ok ? vitalsR.value : null,
    errors: errorsR?.ok ? errorsR.value : null,
    payments: ordersR?.ok
      ? all
          .filter((o) => o.createdAt >= period.start && o.createdAt < period.end && PAYMENT_ISSUES.has(o.financialStatus))
          .sort((a, b) => b.createdAt - a.createdAt)
          .slice(0, 10)
          .map((o) => ({ name: o.name, createdAt: o.createdAt, total: o.total, status: o.financialStatus }))
      : null,
    cancelledOrders: ordersR?.ok
      ? all.filter((o) => o.cancelled && o.createdAt >= period.start && o.createdAt < period.end).length
      : null,
  };

  return {
    generatedAt: now,
    period: {
      key: period.key,
      label: period.label,
      granularity: period.granularity,
      start: period.start,
      end: period.end,
      prevStart: period.prevStart,
      prevEnd: period.prevEnd,
      bucketLabels: period.buckets.map((b) => b.label),
      ...(period.from ? { from: period.from, to: period.to } : {}),
    },
    currency,
    ...(want("kpis") ? { kpis } : {}),
    ...(want("funnel") ? { funnel } : {}),
    ...(want("cart") ? { cart } : {}),
    ...(want("products") ? { products } : {}),
    ...(want("acquisition") ? { acquisition } : {}),
    ...(want("customers") ? { customers } : {}),
    ...(needHealth ? { health } : {}),
    notices,
  };
}

export type { Ratio };
