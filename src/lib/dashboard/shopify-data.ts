import "server-only";
import { adminConfigured, adminFetch } from "@/lib/shopify/admin";
import { shopifyFetch } from "@/lib/shopify/client";
import { SOURCE_ATTRIBUTE } from "@/lib/shopify/cart";

/* ══════════════════════════════════════════════════════════════
   SHOPIFY_DATA.DLL — lectures Admin API pour le tableau de bord

   Uniquement des LECTURES : commandes, catalogue (stock, coût),
   paniers abandonnés. Portées requises sur l'appli du Dev Dashboard
   Shopify, en plus de read_customers déjà accordée :
     read_orders, read_products, read_inventory
   et read_all_orders pour remonter au-delà de 60 jours.

   Coût des requêtes : Shopify refuse toute requête dont le coût
   estimé dépasse 1 000 points. Le coût dépend du nombre d'éléments
   demandés par page : on part d'une taille de page raisonnable et on
   la divise par deux si Shopify la refuse, plutôt que de figer une
   valeur qui casserait au premier champ ajouté.

   Cache : 60 s par instance pour les commandes, 10 min pour le
   catalogue. Assez pour que basculer d'une période à l'autre soit
   instantané, assez court pour rester « temps réel » à l'échelle
   d'une boutique de pièces uniques.
   ══════════════════════════════════════════════════════════════ */

export { adminConfigured };

export class ShopifyDataError extends Error {
  constructor(
    message: string,
    readonly kind: "scope" | "error",
  ) {
    super(message);
    this.name = "ShopifyDataError";
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function explain(err: unknown): ShopifyDataError {
  const message = err instanceof Error ? err.message : String(err);
  /* Le texte brut de Shopify est gardé en fin de message : il dit quel champ
     coince, ce qui suffit à trancher sans relire les journaux Vercel. Il ne
     contient rien de secret (ni jeton, ni donnée cliente). */
  const raw = message.replace(/^Shopify Admin API error:\s*/, "").slice(0, 300);
  if (/not approved to access|protected customer data/i.test(message)) {
    return new ShopifyDataError(
      `Shopify bloque l'accès aux données clientes protégées : dans le Dev Dashboard Shopify, demander l'accès « Protected customer data » pour l'appli. Détail Shopify : ${raw}`,
      "scope",
    );
  }
  if (/access denied|required access|access scope/i.test(message)) {
    const scopes = [...new Set(message.match(/\b(?:read|write)_[a-z_]+/g) ?? [])];
    return new ShopifyDataError(
      `Accès refusé par Shopify${scopes.length ? ` : portée ${scopes.join(", ")} manquante` : ""}. À ajouter sur l'appli du Dev Dashboard Shopify, puis approuver la nouvelle version sur la boutique. Détail Shopify : ${raw}`,
      "scope",
    );
  }
  return new ShopifyDataError(message, "error");
}

/** Lecture seule : rejouable sans risque, avec patience si Shopify demande de ralentir. */
async function read<T>(query: string, variables: Record<string, unknown>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await adminFetch<T>(query, variables);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "";
      if (attempt < 3 && /throttled|429|5\d\d/i.test(msg)) {
        await sleep(1000 * (attempt + 1));
        continue;
      }
      throw err;
    }
  }
}

const isCostError = (err: unknown) =>
  err instanceof Error && /max(imum)? cost|exceeds the single query/i.test(err.message);

type PageInfo = { hasNextPage: boolean; endCursor: string | null };
type Conn<N> = { pageInfo: PageInfo; nodes: N[] };

async function paginate<N>(
  build: (first: number) => string,
  variables: Record<string, unknown>,
  pick: (data: unknown) => Conn<N>,
  initialFirst: number,
  maxNodes: number,
): Promise<{ nodes: N[]; truncated: boolean }> {
  let first = initialFirst;
  let after: string | null = null;
  const nodes: N[] = [];

  for (let guard = 0; guard < 200; guard++) {
    let conn: Conn<N>;
    try {
      conn = pick(await read<unknown>(build(first), { ...variables, after }));
    } catch (err) {
      if (isCostError(err) && first > 3) {
        first = Math.max(3, Math.floor(first / 2));
        continue;
      }
      throw explain(err);
    }
    nodes.push(...conn.nodes);
    if (!conn.pageInfo.hasNextPage) return { nodes, truncated: false };
    if (nodes.length >= maxNodes) return { nodes, truncated: true };
    after = conn.pageInfo.endCursor;
  }
  return { nodes, truncated: true };
}

/* ── Cache mémoire ────────────────────────────────────────────────────── */

const memo = new Map<string, { at: number; value: Promise<unknown> }>();

function cached<T>(key: string, ttlMs: number, fresh: boolean, fn: () => Promise<T>): Promise<T> {
  const hit = memo.get(key);
  if (!fresh && hit && Date.now() - hit.at < ttlMs) return hit.value as Promise<T>;
  const value = fn();
  memo.set(key, { at: Date.now(), value });
  value.catch(() => memo.delete(key));
  if (memo.size > 50) memo.delete(memo.keys().next().value as string);
  return value;
}

const money = (m: { shopMoney: { amount: string } } | null | undefined) => Number(m?.shopMoney.amount ?? 0) || 0;
const iso = (ms: number) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");

/* ── Commandes ────────────────────────────────────────────────────────── */

export interface OrderLine {
  variantId: string | null;
  title: string;
  quantity: number;
  /** Montant de la ligne après remises. */
  revenue: number;
}

export interface OrderRow {
  id: string;
  name: string;
  createdAt: number;
  currency: string;
  cancelled: boolean;
  financialStatus: string;
  /** Payé TTC, remises déduites, avant remboursements. */
  total: number;
  discounts: number;
  refunded: number;
  /** Encaissé net : paiements − remboursements. */
  netPayment: number;
  codes: string[];
  /** Canal d'acquisition attribué (« social:instagram »), si la cliente l'a consenti. */
  source: string | null;
  customerId: string | null;
  customerOrderCount: number;
  customerSpent: number;
  /** C'est la toute première commande de la cliente. Null sans fiche client. */
  firstOrder: boolean | null;
  lines: OrderLine[];
}

const LINES_PER_ORDER = 10;

const ordersQuery = (first: number) => /* GraphQL */ `
  query DashOrders($q: String!, $after: String) {
    orders(first: ${first}, after: $after, query: $q, sortKey: CREATED_AT) {
      pageInfo { hasNextPage endCursor }
      nodes {
        id
        name
        createdAt
        test
        cancelledAt
        currencyCode
        displayFinancialStatus
        totalPriceSet { shopMoney { amount } }
        totalDiscountsSet { shopMoney { amount } }
        totalRefundedSet { shopMoney { amount } }
        netPaymentSet { shopMoney { amount } }
        discountCodes
        customAttributes { key value }
        customer {
          id
          numberOfOrders
          amountSpent { amount }
          orders(first: 1, sortKey: CREATED_AT) { nodes { id } }
        }
        lineItems(first: ${LINES_PER_ORDER}) {
          nodes {
            title
            quantity
            discountedTotalSet { shopMoney { amount } }
            variant { id }
          }
        }
      }
    }
  }
`;

type Money = { shopMoney: { amount: string } };
type RawOrder = {
  id: string;
  name: string;
  createdAt: string;
  test: boolean;
  cancelledAt: string | null;
  currencyCode: string;
  displayFinancialStatus: string | null;
  totalPriceSet: Money;
  totalDiscountsSet: Money | null;
  totalRefundedSet: Money | null;
  netPaymentSet: Money | null;
  discountCodes: string[];
  customAttributes: { key: string; value: string | null }[];
  customer: {
    id: string;
    numberOfOrders: string;
    amountSpent: { amount: string } | null;
    orders: { nodes: { id: string }[] };
  } | null;
  lineItems: {
    nodes: {
      title: string;
      quantity: number;
      discountedTotalSet: Money | null;
      variant: { id: string } | null;
    }[];
  };
};

function mapOrder(o: RawOrder): OrderRow {
  return {
    id: o.id,
    name: o.name,
    createdAt: Date.parse(o.createdAt),
    currency: o.currencyCode,
    cancelled: o.cancelledAt !== null,
    financialStatus: o.displayFinancialStatus ?? "UNKNOWN",
    total: money(o.totalPriceSet),
    discounts: money(o.totalDiscountsSet),
    refunded: money(o.totalRefundedSet),
    netPayment: money(o.netPaymentSet),
    codes: o.discountCodes ?? [],
    source: o.customAttributes?.find((a) => a.key === SOURCE_ATTRIBUTE)?.value ?? null,
    customerId: o.customer?.id ?? null,
    customerOrderCount: Number(o.customer?.numberOfOrders ?? 0) || 0,
    customerSpent: Number(o.customer?.amountSpent?.amount ?? 0) || 0,
    firstOrder: o.customer ? o.customer.orders.nodes[0]?.id === o.id : null,
    lines: o.lineItems.nodes.map((l) => ({
      variantId: l.variant?.id ?? null,
      title: l.title,
      quantity: l.quantity,
      revenue: money(l.discountedTotalSet),
    })),
  };
}

/** Commandes (hors tests) créées dans [from, to[. */
export function fetchOrders(from: number, to: number, fresh = false): Promise<{ orders: OrderRow[]; truncated: boolean }> {
  /* Bornes arrondies à la minute : la clé de cache reste stable d'une
     requête à l'autre, et aucune commande ne peut dater du futur. */
  const a = Math.floor(from / 60_000) * 60_000;
  const b = Math.ceil(to / 60_000) * 60_000;
  return cached(`orders:${a}:${b}`, 60_000, fresh, async () => {
    const { nodes, truncated } = await paginate<RawOrder>(
      ordersQuery,
      { q: `created_at:>='${iso(a)}' created_at:<'${iso(b)}'` },
      (d) => (d as { orders: Conn<RawOrder> }).orders,
      16,
      3000,
    );
    return { orders: nodes.filter((o) => !o.test).map(mapOrder), truncated };
  });
}

/* ── Catalogue ────────────────────────────────────────────────────────── */

export interface CatalogueProduct {
  id: string;
  handle: string;
  title: string;
  status: string;
  createdAt: number;
  publishedAt: number | null;
  productType: string;
  tags: string[];
  image: string | null;
  price: number | null;
  totalInventory: number | null;
  tracksInventory: boolean;
  variants: { id: string; cost: number | null }[];
}

const productsQuery = (withCost: boolean) => (first: number) => /* GraphQL */ `
  query DashProducts($after: String) {
    products(first: ${first}, after: $after, sortKey: CREATED_AT, reverse: true) {
      pageInfo { hasNextPage endCursor }
      nodes {
        id
        handle
        title
        status
        createdAt
        publishedAt
        productType
        tags
        totalInventory
        tracksInventory
        featuredMedia { preview { image { url } } }
        variants(first: 5) {
          nodes {
            id
            price
            ${withCost ? "inventoryItem { unitCost { amount } }" : ""}
          }
        }
      }
    }
  }
`;

type RawProduct = {
  id: string;
  handle: string;
  title: string;
  status: string;
  createdAt: string;
  publishedAt: string | null;
  productType: string;
  tags: string[];
  totalInventory: number | null;
  tracksInventory: boolean;
  featuredMedia: { preview: { image: { url: string } | null } | null } | null;
  variants: { nodes: { id: string; price: string; inventoryItem?: { unitCost: { amount: string } | null } | null }[] };
};

/* Le coût d'achat vit sur l'article de stock, qui demande read_inventory.
   Sans cette portée, on lit le catalogue quand même, sans les coûts : la
   marge devient indisponible, le reste du tableau de bord fonctionne. */
async function readCatalogue(): Promise<{ nodes: RawProduct[]; truncated: boolean; costs: boolean }> {
  const pick = (d: unknown) => (d as { products: Conn<RawProduct> }).products;
  try {
    return { ...(await paginate<RawProduct>(productsQuery(true), {}, pick, 40, 5000)), costs: true };
  } catch (err) {
    if (!(err instanceof ShopifyDataError) || err.kind !== "scope") throw err;
    return { ...(await paginate<RawProduct>(productsQuery(false), {}, pick, 40, 5000)), costs: false };
  }
}

export function fetchCatalogue(
  fresh = false,
): Promise<{ products: CatalogueProduct[]; truncated: boolean; costs: boolean }> {
  return cached("catalogue", 10 * 60_000, fresh, async () => {
    const { nodes, truncated, costs } = await readCatalogue();
    const products = nodes.map((p): CatalogueProduct => {
      const prices = p.variants.nodes.map((v) => Number(v.price)).filter((n) => Number.isFinite(n));
      return {
        id: p.id,
        handle: p.handle,
        title: p.title,
        status: p.status,
        createdAt: Date.parse(p.createdAt),
        publishedAt: p.publishedAt ? Date.parse(p.publishedAt) : null,
        productType: p.productType,
        tags: p.tags,
        image: p.featuredMedia?.preview?.image?.url ?? null,
        price: prices.length ? Math.min(...prices) : null,
        totalInventory: p.totalInventory,
        tracksInventory: p.tracksInventory,
        variants: p.variants.nodes.map((v) => {
          const cost = v.inventoryItem?.unitCost ? Number(v.inventoryItem.unitCost.amount) : NaN;
          return { id: v.id, cost: Number.isFinite(cost) && cost > 0 ? cost : null };
        }),
      };
    });
    return { products, truncated, costs };
  });
}

/* ── Paniers abandonnés au paiement ───────────────────────────────────── */

export interface AbandonedCheckout {
  createdAt: number;
  completed: boolean;
  total: number;
}

const abandonedQuery = (first: number) => /* GraphQL */ `
  query DashAbandoned($q: String!, $after: String) {
    abandonedCheckouts(first: ${first}, after: $after, query: $q) {
      pageInfo { hasNextPage endCursor }
      nodes {
        createdAt
        completedAt
        totalPriceSet { shopMoney { amount } }
      }
    }
  }
`;

type RawAbandoned = { createdAt: string; completedAt: string | null; totalPriceSet: Money | null };

export function fetchAbandoned(from: number, to: number, fresh = false): Promise<AbandonedCheckout[]> {
  const a = Math.floor(from / 60_000) * 60_000;
  const b = Math.ceil(to / 60_000) * 60_000;
  return cached(`abandoned:${a}:${b}`, 60_000, fresh, async () => {
    const { nodes } = await paginate<RawAbandoned>(
      abandonedQuery,
      { q: `created_at:>='${iso(a)}' created_at:<'${iso(b)}'` },
      (d) => (d as { abandonedCheckouts: Conn<RawAbandoned> }).abandonedCheckouts,
      100,
      3000,
    );
    return nodes.map((n) => ({
      createdAt: Date.parse(n.createdAt),
      completed: n.completedAt !== null,
      total: money(n.totalPriceSet),
    }));
  });
}

/* ── Sondes de santé ──────────────────────────────────────────────────── */

async function timed(fn: () => Promise<unknown>): Promise<number> {
  const t0 = performance.now();
  await fn();
  return Math.round(performance.now() - t0);
}

export function probeAdmin(): Promise<number> {
  return timed(() => adminFetch(`query { shop { name } }`, {}));
}

export function probeStorefront(): Promise<number> {
  return timed(() => shopifyFetch(`query DashProbe { shop { name } }`, undefined, 0));
}
