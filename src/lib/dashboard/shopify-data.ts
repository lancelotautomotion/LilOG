import "server-only";
import { adminConfigured, adminFetch } from "@/lib/shopify/admin";
import { shopifyFetch } from "@/lib/shopify/client";
import { SOURCE_ATTRIBUTE } from "@/lib/shopify/cart";
import { resolveSizes } from "@/lib/sizes";
import { changeFloor } from "@/lib/dashboard/change-floor";
import type { ChangeScope } from "@/lib/ops/webhooks";
import { parseMetafieldValue, variantSize, type CatalogueProduct } from "@/lib/ops/catalogue";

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

  for (let guard = 0; guard < 600; guard++) {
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

/**
 * Lecture mémorisée `ttlMs` sur l'instance. Avec un périmètre, une entrée
 * antérieure au dernier changement signalé par webhook est périmée
 * (voir @/lib/dashboard/change-floor) : le plancher n'est consulté que
 * lorsqu'il y a une entrée à valider.
 */
function cached<T>(key: string, ttlMs: number, fresh: boolean, fn: () => Promise<T>, scope?: ChangeScope): Promise<T> {
  const start = (): Promise<T> => {
    const value = fn();
    memo.set(key, { at: Date.now(), value });
    value.catch(() => {
      if (memo.get(key)?.value === value) memo.delete(key);
    });
    if (memo.size > 50) memo.delete(memo.keys().next().value as string);
    return value;
  };
  const valid = (floor: number) => {
    const hit = memo.get(key);
    return hit && hit.at >= floor && Date.now() - hit.at < ttlMs ? (hit.value as Promise<T>) : null;
  };
  if (fresh) return start();
  const hit = valid(0);
  if (!hit) return start();
  if (!scope) return hit;
  return changeFloor(scope).then((floor) => valid(floor) ?? start());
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
  /** La commande a plus de lignes que celles lues (LINES_PER_ORDER). */
  moreLines: boolean;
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
          pageInfo { hasNextPage }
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
    pageInfo?: { hasNextPage: boolean };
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
    moreLines: o.lineItems.pageInfo?.hasNextPage ?? false,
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
  }, "orders");
}

/* ── Remboursements ───────────────────────────────────────────────────── */

/* Lus seulement pour les commandes qui en ont (montant remboursé > 0),
   en une requête `nodes` par petit groupe : la marge doit savoir quelles
   pièces sont revenues en stock, ce que le total remboursé ne dit pas. */

export interface RefundRow {
  orderId: string;
  variantId: string | null;
  quantity: number;
  /** Montant remboursé pour ces pièces (TTC). */
  amount: number;
  /** Pièces remises en stock. */
  restocked: boolean;
}

const REFUND_BATCH = 5;

const refundsQuery = /* GraphQL */ `
  query DashRefunds($ids: [ID!]!) {
    nodes(ids: $ids) {
      ... on Order {
        id
        refunds(first: 5) {
          refundLineItems(first: 10) {
            nodes {
              quantity
              restocked
              subtotalSet { shopMoney { amount } }
              lineItem { variant { id } }
            }
          }
        }
      }
    }
  }
`;

type RawRefundOrder = {
  id: string;
  refunds: {
    refundLineItems: {
      nodes: { quantity: number; restocked: boolean; subtotalSet: Money | null; lineItem: { variant: { id: string } | null } | null }[];
    };
  }[];
} | null;

export function fetchRefunds(orderIds: readonly string[], fresh = false): Promise<RefundRow[]> {
  const ids = [...new Set(orderIds)].sort();
  if (ids.length === 0) return Promise.resolve([]);
  return cached(`refunds:${ids.join(",")}`, 60_000, fresh, async () => {
    const out: RefundRow[] = [];
    for (let i = 0; i < ids.length; i += REFUND_BATCH) {
      let data: { nodes: RawRefundOrder[] };
      try {
        data = await read<{ nodes: RawRefundOrder[] }>(refundsQuery, { ids: ids.slice(i, i + REFUND_BATCH) });
      } catch (err) {
        throw explain(err);
      }
      for (const o of data.nodes) {
        if (!o?.refunds) continue;
        for (const r of o.refunds)
          for (const l of r.refundLineItems.nodes)
            out.push({
              orderId: o.id,
              variantId: l.lineItem?.variant?.id ?? null,
              quantity: l.quantity,
              amount: money(l.subtotalSet),
              restocked: l.restocked,
            });
      }
    }
    return out;
  }, "orders");
}

/* ── Catalogue ────────────────────────────────────────────────────────── */

/* Une seule lecture du catalogue pour toute la console : radar, top
   produits, inventaire et tâches partagent ce résultat (cache 10 min).
   Ajouter un module ne doit jamais ajouter une deuxième pagination. */
export type { CatalogueProduct, CatalogueVariant } from "@/lib/ops/catalogue";

const SIZE_KEYS = [
  ["shopify", "size"],
  ["custom", "taille"],
  ["shopify", "clothing-size"],
  ["shopify", "shoe-size"],
] as const;

const VARIANTS_READ = 10;

/* Champs lus pour chaque fiche, partagés par la lecture du catalogue
   entier et celle d'une seule fiche : une pièce a la même forme partout. */
const productFields = (withInventory: boolean) => /* GraphQL */ `
        id
        handle
        title
        status
        createdAt
        publishedAt
        productType
        vendor
        tags
        isGiftCard
        totalInventory
        tracksInventory
        featuredMedia { preview { image { url } } }
        collections(first: 10) { nodes { handle } }
        options { name values }
        ${SIZE_KEYS.map(([ns, key], i) => `size${i}: metafield(namespace: "${ns}", key: "${key}") { value }`).join("\n        ")}
        variants(first: ${VARIANTS_READ}) {
          pageInfo { hasNextPage }
          nodes {
            id
            title
            sku
            price
            selectedOptions { name value }
            ${withInventory ? "inventoryQuantity inventoryItem { tracked unitCost { amount } }" : ""}
          }
        }
`;

const productsQuery = (withInventory: boolean) => (first: number) => /* GraphQL */ `
  query DashProducts($after: String) {
    products(first: ${first}, after: $after, sortKey: CREATED_AT, reverse: true) {
      pageInfo { hasNextPage endCursor }
      nodes {${productFields(withInventory)}
      }
    }
  }
`;

const productQuery = (withInventory: boolean) => /* GraphQL */ `
  query DashProduct($id: ID!) {
    product(id: $id) {${productFields(withInventory)}
    }
  }
`;

type RawVariant = {
  id: string;
  title: string;
  sku: string | null;
  price: string;
  selectedOptions: { name: string; value: string }[];
  inventoryQuantity?: number | null;
  inventoryItem?: { tracked: boolean | null; unitCost: { amount: string } | null } | null;
};

type RawProduct = {
  id: string;
  handle: string;
  title: string;
  status: string;
  createdAt: string;
  publishedAt: string | null;
  productType: string;
  vendor: string | null;
  tags: string[];
  isGiftCard: boolean;
  totalInventory: number | null;
  tracksInventory: boolean;
  featuredMedia: { preview: { image: { url: string } | null } | null } | null;
  collections: { nodes: { handle: string }[] };
  options: { name: string; values: string[] | null }[] | null;
  variants: { pageInfo: { hasNextPage: boolean }; nodes: RawVariant[] };
} & Record<`size${0 | 1 | 2 | 3}`, { value: string } | null>;

/* Le stock par variante et le coût vivent sur l'article de stock, qui
   demande read_inventory. Sans cette portée, on lit le catalogue quand
   même : quantités au niveau de la fiche, coûts absents. */
async function readCatalogue(): Promise<{ nodes: RawProduct[]; truncated: boolean; costs: boolean }> {
  const pick = (d: unknown) => (d as { products: Conn<RawProduct> }).products;
  try {
    return { ...(await paginate<RawProduct>(productsQuery(true), {}, pick, 20, 5000)), costs: true };
  } catch (err) {
    if (!(err instanceof ShopifyDataError) || err.kind !== "scope") throw err;
    return { ...(await paginate<RawProduct>(productsQuery(false), {}, pick, 20, 5000)), costs: false };
  }
}

/* ── Libellés des tailles ─────────────────────────────────────────────
   Les champs Taille de la taxonomie Shopify ne stockent pas « M » mais
   une référence à un metaobject (« gid://shopify/Metaobject/… ») dont le
   libellé se lit à part. Il n'y en a que quelques dizaines (XS, S, 38…) :
   une requête `nodes` groupée suffit pour tout le catalogue. Elle demande
   la portée read_metaobjects ; sans elle, la console reprend les tailles
   que la vitrine sait déjà lire (fiches publiées seulement). */

const labelsQuery = /* GraphQL */ `
  query DashSizeLabels($ids: [ID!]!) {
    nodes(ids: $ids) {
      ... on Metaobject { id displayName field(key: "label") { value } }
    }
  }
`;

type RawLabel = { id?: string; displayName?: string | null; field?: { value: string | null } | null } | null;

async function readSizeLabels(gids: string[]): Promise<Map<string, string>> {
  const labels = new Map<string, string>();
  for (let i = 0; i < gids.length; i += 100) {
    let data: { nodes: RawLabel[] };
    try {
      data = await read<{ nodes: RawLabel[] }>(labelsQuery, { ids: gids.slice(i, i + 100) });
    } catch (err) {
      throw explain(err);
    }
    for (const n of data.nodes) {
      const label = n?.field?.value || n?.displayName;
      if (n?.id && label) labels.set(n.id, label);
    }
  }
  return labels;
}

/** Tailles par handle, telles que la vitrine les lit (repli sans read_metaobjects). */
async function storefrontSizes(): Promise<Map<string, string[]>> {
  const { getAllProducts } = await import("@/lib/shopify/products");
  const products = await getAllProducts();
  return new Map(products.map((p) => [p.handle, p.sizes]));
}

export interface CatalogueRead {
  products: CatalogueProduct[];
  truncated: boolean;
  /** Portée read_inventory accordée : stock par variante et coûts Shopify lus. */
  costs: boolean;
  /** Pourquoi une partie des tailles n'a pas pu être lue, s'il y a lieu. */
  sizeNotice: string | null;
}

export function fetchCatalogue(fresh = false): Promise<CatalogueRead> {
  return cached("catalogue", 10 * 60_000, fresh, async () => {
    const { nodes, truncated, costs } = await readCatalogue();
    const { products, sizeNotice } = await toCatalogue(nodes);
    return { products, truncated, costs, sizeNotice };
  }, "catalogue");
}

/**
 * Une seule fiche, par son identifiant numérique : pour la page d'une
 * pièce, sans relire tout le catalogue quand il n'est pas en cache.
 * Null si la fiche n'existe pas.
 */
export function fetchProduct(id: string, fresh = false): Promise<{ product: CatalogueProduct | null; costs: boolean }> {
  if (!/^\d{1,20}$/.test(id)) return Promise.resolve({ product: null, costs: false });
  return cached(`product:${id}`, 60_000, fresh, async () => {
    const vars = { id: `gid://shopify/Product/${id}` };
    let node: RawProduct | null;
    let costs = true;
    try {
      node = (await read<{ product: RawProduct | null }>(productQuery(true), vars)).product;
    } catch (err) {
      const e = explain(err);
      if (e.kind !== "scope") throw e;
      costs = false;
      try {
        node = (await read<{ product: RawProduct | null }>(productQuery(false), vars)).product;
      } catch (err2) {
        throw explain(err2);
      }
    }
    if (!node) return { product: null, costs };
    const { products } = await toCatalogue([node]);
    return { product: products[0] ?? null, costs };
  }, "catalogue");
}

/** Fiches brutes → forme commune, tailles résolues (libellés de metaobjects compris). */
async function toCatalogue(nodes: RawProduct[]): Promise<{ products: CatalogueProduct[]; sizeNotice: string | null }> {
  const raw = nodes.map((p) => ({
    p,
    metas: SIZE_KEYS.map((_, i) => parseMetafieldValue(p[`size${i as 0 | 1 | 2 | 3}`]?.value)),
  }));
  const gids = [...new Set(raw.flatMap((r) => r.metas.flatMap((m) => m.gids)))];

  let labels: Map<string, string> | null = new Map();
  let fallback: Map<string, string[]> | null = null;
  let sizeNotice: string | null = null;
  if (gids.length > 0) {
    try {
      labels = await readSizeLabels(gids);
    } catch (err) {
      labels = null;
      sizeNotice =
        err instanceof ShopifyDataError && err.kind === "scope"
          ? "Tailles lues sur la vitrine : ajouter la portée read_metaobjects à l'appli Shopify pour lire aussi celles des brouillons."
          : "Libellés de taille Shopify indisponibles : tailles lues sur la vitrine, brouillons sans taille.";
      fallback = await storefrontSizes().catch(() => null);
      if (!fallback) sizeNotice = "Tailles indisponibles : ni l'Admin Shopify ni la vitrine n'ont répondu.";
    }
  }

  const products = raw.map(({ p, metas }): CatalogueProduct => {
    let unreadable = false;
    const metaLists = metas.map((m) => {
      if (!labels) return m.texts;
      const resolved = m.gids.map((g) => labels.get(g)).filter((v): v is string => Boolean(v));
      if (resolved.length < m.gids.length) unreadable = true;
      return [...m.texts, ...resolved];
    });
    if (!labels && metas.some((m) => m.gids.length > 0)) {
      const shown = fallback?.get(p.handle);
      if (shown) metaLists.unshift(shown);
      else unreadable = true;
    }
    const resolved = resolveSizes({
      metaLists,
      options: (p.options ?? []).map((o) => ({ name: o.name, values: o.values ?? [] })),
    });
    if (resolved.sizes.length > 0 || resolved.oneSize) unreadable = false;

    const single = p.variants.nodes.length === 1 && !p.variants.pageInfo.hasNextPage;
    const variants = p.variants.nodes.map((v) => {
      const cost = v.inventoryItem?.unitCost ? Number(v.inventoryItem.unitCost.amount) : NaN;
      const price = Number(v.price);
      const tracked = v.inventoryItem ? (v.inventoryItem.tracked ?? null) : single ? p.tracksInventory : null;
      const quantity =
        typeof v.inventoryQuantity === "number"
          ? v.inventoryQuantity
          : single && p.tracksInventory
            ? p.totalInventory
            : null;
      return {
        id: v.id,
        title: v.title,
        sku: v.sku || null,
        price: Number.isFinite(price) ? price : null,
        quantity,
        tracked,
        size: variantSize(v.selectedOptions ?? [], resolved),
        cost: Number.isFinite(cost) && cost > 0 ? cost : null,
      };
    });
    const prices = variants.map((v) => v.price).filter((n): n is number => n !== null);

    return {
      id: p.id,
      handle: p.handle,
      title: p.title,
      status: p.status,
      createdAt: Date.parse(p.createdAt),
      publishedAt: p.publishedAt ? Date.parse(p.publishedAt) : null,
      productType: p.productType,
      vendor: p.vendor ?? "",
      tags: p.tags,
      image: p.featuredMedia?.preview?.image?.url ?? null,
      price: prices.length ? Math.min(...prices) : null,
      totalInventory: p.totalInventory,
      tracksInventory: p.tracksInventory,
      giftCard: p.isGiftCard,
      collections: p.collections.nodes.map((c) => c.handle),
      moreVariants: p.variants.pageInfo.hasNextPage,
      sizes: resolved.sizes,
      oneSize: resolved.oneSize,
      sizeUnreadable: unreadable,
      variants,
    };
  });
  return { products, sizeNotice };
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
