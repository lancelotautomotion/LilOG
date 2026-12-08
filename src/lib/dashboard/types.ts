/* ══════════════════════════════════════════════════════════════
   Contrat de données du tableau de bord CEO (serveur → client)

   Chaque section porte son propre état : une source en panne ou non
   configurée n'éteint que ce qui dépend d'elle, le reste s'affiche.
   ══════════════════════════════════════════════════════════════ */

import type { DormantStock } from "@/lib/ops/dormant";
import type { Channel } from "@/lib/dashboard/sources";
import type { RangeKey } from "@/lib/dashboard/periods";

export type SectionState<T> =
  | { status: "ok"; data: T; notes?: string[] }
  | { status: "unconfigured"; message: string }
  | { status: "error"; message: string };

/** Une valeur, sa valeur sur la période précédente, et leurs courbes (même découpage). */
export interface Metric {
  value: number | null;
  prev: number | null;
  series: number[];
  prevSeries: number[];
}

export interface PeriodInfo {
  key: RangeKey;
  label: string;
  granularity: "hour" | "day";
  start: number;
  end: number;
  prevStart: number;
  prevEnd: number;
  bucketLabels: string[];
  from?: string;
  to?: string;
}

export interface Kpis {
  grossRevenue: Metric;
  netRevenue: Metric;
  orders: Metric;
  aov: Metric;
  /** Commandes / sessions. Null sans mesure first-party. */
  conversion: Metric | null;
  sessions: Metric | null;
  /** Marge brute réalisée (moteur Finance), null tant qu'aucun coût d'achat n'est saisi dans la console. */
  margin: (Metric & { coverage: number }) | null;
  /** Encaissé net (paiements − remboursements), toujours disponible. */
  netPayment: Metric;
  discounts: number;
  refunds: number;
}

export interface FunnelStep {
  key: "sessions" | "product" | "cart" | "checkout" | "orders";
  label: string;
  value: number | null;
  prev: number | null;
}

export interface Funnel {
  steps: FunnelStep[];
  /** Pages vues (chaque page ouverte compte), l'unité des « Vues » de Google Analytics. */
  pageViews: { value: number; prev: number | null };
}

export interface Ratio {
  value: number | null;
  prev: number | null;
}

export interface ProductRef {
  handle: string;
  title: string;
  image: string | null;
  price: number | null;
  available: boolean;
  inventory: number | null;
}

export interface CartIntel {
  addToCartRate: Ratio;
  cartAbandonment: Ratio;
  checkoutAbandonment: Ratio;
  /** Paniers abandonnés au paiement (Shopify : coordonnées saisies, commande non passée). */
  abandoned: { count: number; value: number; recovered: number; prevValue: number } | null;
  upt: Ratio;
  addedNotBought: (ProductRef & { adds: number; views: number })[] | null;
  discounts: {
    share: Ratio;
    total: number;
    codes: { code: string; orders: number; revenue: number }[];
  } | null;
}

export interface ProductStat extends ProductRef {
  views: number;
  adds: number;
  units: number;
  revenue: number;
  /** Ventes / vues. */
  conversion: number | null;
  /** Ajouts au panier / vues. */
  addRate: number | null;
}

export interface Radar {
  gems: ProductStat[];
  leaks: ProductStat[];
  hot: ProductStat[];
  lowStock: (ProductStat & { unitsLast30: number; daysOfCover: number | null })[];
  /** Stock dormant (8 fiches les plus anciennes, totaux sur toutes). */
  dormant: DormantStock;
  /** Les coûts d'achat ont pu être lus : la valeur au coût est significative. */
  dormantCosts: boolean;
}

export interface ProductsData {
  rows: ProductStat[];
  /** Les vues et ajouts manquent (pas de mesure first-party) : seul le CA est classable. */
  trafficAvailable: boolean;
  radar: Radar;
}

export interface ChannelRow {
  channel: Channel;
  label: string;
  sessions: number;
  prevSessions: number;
  productSessions: number;
  cartSessions: number;
  checkoutSessions: number;
  orders: number;
  revenue: number;
}

export interface Acquisition {
  channels: ChannelRow[];
  details: { channel: Channel | null; detail: string; sessions: number; checkouts: number }[];
  attributedOrders: number;
  totalOrders: number;
  trafficAvailable: boolean;
}

export interface Customers {
  customers: number;
  newCustomers: number;
  returningCustomers: number;
  newRevenue: number;
  returningRevenue: number;
  repeatRate: Ratio;
  avgLtv: number | null;
  avgOrdersPerCustomer: number | null;
}

export type CheckStatus = "ok" | "warn" | "down" | "off";

export interface HealthCheck {
  key: string;
  label: string;
  status: CheckStatus;
  latencyMs?: number;
  detail: string;
}

export interface Vital {
  metric: "LCP" | "INP" | "CLS" | "TTFB";
  group: "home" | "product" | "listing" | "cart" | "other";
  p75: number | null;
  samples: number;
}

export interface Health {
  checks: HealthCheck[];
  vitals: Vital[] | null;
  errors: { t: number; kind: string; message: string }[] | null;
  payments: { name: string; createdAt: number; total: number; status: string }[] | null;
  cancelledOrders: number | null;
}

/** Sections que l'API sait calculer ; une page n'en demande que ce qu'elle affiche. */
export const SECTION_KEYS = ["kpis", "funnel", "cart", "products", "acquisition", "customers", "health"] as const;
export type SectionKey = (typeof SECTION_KEYS)[number];

export function isSectionKey(value: unknown): value is SectionKey {
  return typeof value === "string" && (SECTION_KEYS as readonly string[]).includes(value);
}

/** Une section absente n'a pas été demandée. */
export interface DashboardPayload {
  generatedAt: number;
  period: PeriodInfo;
  currency: string;
  kpis?: SectionState<Kpis>;
  funnel?: SectionState<Funnel>;
  cart?: SectionState<CartIntel>;
  products?: SectionState<ProductsData>;
  acquisition?: SectionState<Acquisition>;
  customers?: SectionState<Customers>;
  health?: Health;
  /** Avertissements globaux (historique de commandes limité, etc.). */
  notices: string[];
}

export interface LivePayload {
  at: number;
  state: SectionState<{
    active: number;
    pages: { path: string; count: number }[];
    countries: { code: string; count: number }[];
    channels: { channel: Channel; count: number }[];
  }>;
}
