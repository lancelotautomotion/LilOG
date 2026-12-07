"use client";

import { readConsent } from "@/lib/consent";
import type { CartLine, ProductDetail } from "@/lib/shopify/types";
import { isAdminPath } from "@/lib/admin-path";

/* ══════════════════════════════════════════════════════════════
   ANALYTICS.SYS — événements e-commerce envoyés à Google Analytics 4

   Shopify ne voit que le paiement : la navigation, les fiches et le
   panier se passent ici. Sans ces événements, GA4 ne connaît que des
   pages vues, et l'entonnoir « Parcours d'achat » reste vide.

   Quatre événements, aux noms et au format imposés par GA4 :
     • view_item       ouverture d'une fiche produit
     • add_to_cart     ajout réussi au panier (tous les boutons)
     • view_cart       ouverture du panier
     • begin_checkout  départ vers le paiement Shopify
   L'achat (`purchase`) se mesure côté Shopify, pas ici.

   Consentement : rien n'est envoyé tant que la catégorie « mesure
   d'audience » n'est pas accordée — c'est la même condition que pour
   charger gtag.js (voir `@/components/analytics`). On relit le choix
   à chaque envoi : un retrait en cours de session coupe aussitôt.

   Ordre de chargement : gtag.js est injecté après l'hydratation, donc
   une fiche produit peut émettre `view_item` avant que la commande
   `config` de GA soit dans le dataLayer. Un événement poussé avant la
   `config` n'a pas de destination et risque d'être perdu ; on le met
   donc en attente quelques secondes, le temps que GA s'initialise.

   item_id = handle du produit : c'est la seule clé commune à la fiche
   et aux lignes du panier, ce qui garde les rapports cohérents d'un
   événement à l'autre.
   ══════════════════════════════════════════════════════════════ */

/* ══════════════════════════════════════════════════════════════
   Mesure first-party (tableau de bord CEO, /admin)

   GA ne voit que les visiteuses qui acceptent ses cookies. Le tableau
   de bord a besoin d'un dénominateur fiable (sessions, entonnoir) : les
   mêmes événements partent donc aussi vers /api/t, sous une forme qui
   se passe de consentement au sens de la CNIL (mesure d'audience
   exemptée) :
     • aucun cookie, aucun stockage dans le navigateur ;
     • aucune donnée personnelle conservée côté serveur (voir
       @/lib/dashboard/traffic-store) ;
     • statistiques réservées à l'éditeur, jamais transmises.
   Un refus explicite de la « mesure d'audience » dans le bandeau
   vaut opposition : plus rien ne part.

   Le relevé n'est actif que si le serveur l'a annoncé (`data-fp` sur
   <body>, posé par le layout quand Redis est configuré) : sans
   stockage, aucune requête inutile.
   ══════════════════════════════════════════════════════════════ */

type Landing = { r?: string; us?: string; um?: string; uc?: string; k?: string };

const CLICK_IDS = ["gclid", "gbraid", "wbraid", "fbclid", "ttclid", "msclkid"];

/* Capturé une fois, au chargement de la page d'arrivée : les navigations
   suivantes, côté client, gardent le référent externe d'origine
   (document.referrer ne change pas) mais perdent les paramètres UTM. */
function captureLanding(): Landing {
  const out: Landing = {};
  try {
    if (document.referrer) out.r = new URL(document.referrer).hostname.slice(0, 100);
    const q = new URLSearchParams(location.search);
    const cut = (v: string | null) => (v ? v.slice(0, 100) : undefined);
    out.us = cut(q.get("utm_source"));
    out.um = cut(q.get("utm_medium"));
    out.uc = cut(q.get("utm_campaign"));
    out.k = CLICK_IDS.find((id) => q.has(id));
  } catch {
    /* référent illisible : visite comptée en direct */
  }
  return out;
}

const LANDING: Landing = typeof window === "undefined" ? {} : captureLanding();

export function firstPartyEnabled(): boolean {
  if (typeof window === "undefined") return false;
  if (document.body?.dataset.fp !== "1") return false;
  if (navigator.webdriver) return false;
  if (isAdminPath(location.pathname)) return false;
  return readConsent()?.analytics !== false;
}

export function sendFirstParty(event: string, extra: Record<string, unknown> = {}) {
  if (!firstPartyEnabled()) return;
  const payload = JSON.stringify({
    e: event,
    p: location.pathname,
    ...LANDING,
    c: readConsent()?.analytics === true ? 1 : 0,
    ...extra,
  });
  try {
    if (navigator.sendBeacon?.("/api/t", payload)) return;
  } catch {
    /* sendBeacon refusé (quota) : repli ci-dessous */
  }
  fetch("/api/t", { method: "POST", body: payload, keepalive: true }).catch(() => {});
}

export type GaItem = {
  item_id: string;
  item_name: string;
  price: number;
  quantity: number;
  item_brand?: string;
  item_category?: string;
  item_variant?: string;
};

type GaWindow = Window & { dataLayer?: unknown[] };

/** GA est-il initialisé, c'est-à-dire sa `config` posée dans le dataLayer ? */
function gaConfigured(w: GaWindow): boolean {
  return (
    Array.isArray(w.dataLayer) &&
    w.dataLayer.some((entry) => (entry as ArrayLike<unknown> | null)?.[0] === "config")
  );
}

const RETRY_MS = 250;
const MAX_WAIT_MS = 10_000;

function push(name: string, params: Record<string, unknown>, waited = 0) {
  if (typeof window === "undefined") return;
  if (readConsent()?.analytics !== true) return;
  const w = window as GaWindow;

  if (!gaConfigured(w)) {
    if (waited >= MAX_WAIT_MS) return;
    setTimeout(() => push(name, params, waited + RETRY_MS), RETRY_MS);
    return;
  }

  /* L'objet `arguments`, pas un tableau : c'est ce que gtag.js relit
     (même forme que l'extrait officiel, voir `pushConsent`). */
  const gtag = function () {
    // eslint-disable-next-line prefer-rest-params
    w.dataLayer!.push(arguments);
  } as (...args: unknown[]) => void;
  gtag("event", name, params);
}

function itemsValue(items: GaItem[]): number {
  const value = items.reduce((sum, i) => sum + i.price * i.quantity, 0);
  return Math.round(value * 100) / 100;
}

function sendItems(name: string, items: GaItem[], currency: string) {
  if (items.length === 0) return;
  push(name, { currency, value: itemsValue(items), items });
}

export function lineToItem(line: CartLine, quantity = line.quantity): GaItem {
  return {
    item_id: line.handle,
    item_name: line.title,
    price: line.price,
    quantity,
    ...(line.vendor && { item_brand: line.vendor }),
    ...(line.productType && { item_category: line.productType }),
    ...(line.variantTitle && { item_variant: line.variantTitle }),
  };
}

export function trackViewItem(product: ProductDetail) {
  sendFirstParty("vi", { h: [product.handle], v: product.price });
  sendItems(
    "view_item",
    [
      {
        item_id: product.handle,
        item_name: product.name,
        price: product.price,
        quantity: 1,
        ...(product.vendor && { item_brand: product.vendor }),
        ...(product.productType && { item_category: product.productType }),
      },
    ],
    product.currency,
  );
}

/**
 * Lignes ajoutées, relues dans le panier renvoyé par Shopify : c'est là
 * que se trouvent le titre, le prix et le type. La quantité est celle
 * demandée, pas celle de la ligne (qui cumulerait un ajout antérieur).
 */
export function trackAddToCart(
  lines: CartLine[],
  added: { variantId: string; quantity: number }[],
  currency: string,
) {
  const items = added.flatMap(({ variantId, quantity }) => {
    const line = lines.find((l) => l.variantId === variantId);
    return line ? [lineToItem(line, quantity)] : [];
  });
  if (items.length) {
    sendFirstParty("atc", { h: items.map((i) => i.item_id), v: itemsValue(items) });
  }
  sendItems("add_to_cart", items, currency);
}

export function trackViewCart(lines: CartLine[], currency: string) {
  sendFirstParty("vc", { v: itemsValue(lines.map((l) => lineToItem(l))) });
  sendItems("view_cart", lines.map((l) => lineToItem(l)), currency);
}

export function trackBeginCheckout(lines: CartLine[], currency: string) {
  const items = lines.map((l) => lineToItem(l));
  sendFirstParty("bc", { h: items.map((i) => i.item_id).slice(0, 20), v: itemsValue(items) });
  sendItems("begin_checkout", lines.map((l) => lineToItem(l)), currency);
}
