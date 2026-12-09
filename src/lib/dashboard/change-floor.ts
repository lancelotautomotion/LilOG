import "server-only";
import { db, dbConfigured } from "@/lib/db/client";
import { readChangeFloors } from "@/lib/db/sync";
import type { ChangeScope } from "@/lib/ops/webhooks";

/* ══════════════════════════════════════════════════════════════
   Plancher de fraîcheur des caches Shopify

   Chaque instance garde le catalogue et les commandes en mémoire
   (10 min, 60 s). Un webhook enregistre en base l'heure du dernier
   changement ; une entrée de cache plus ancienne est alors périmée,
   sur toutes les instances, pas seulement celle qui a reçu le webhook.

   La lecture est partagée 5 s par instance (une page de la console lit
   le catalogue plusieurs fois) et bornée à 1,5 s : une base lente ou
   absente ne ralentit jamais la console, le cache reprend alors sa
   seule durée de vie, comme avant les webhooks.
   ══════════════════════════════════════════════════════════════ */

const SHARE_MS = 5_000;
const TIMEOUT_MS = 1_500;
const NONE: Record<ChangeScope, number> = { catalogue: 0, orders: 0 };

let memo: { at: number; value: Promise<Record<ChangeScope, number>> } | null = null;

function withTimeout<T>(p: Promise<T>, ms: number, fallback: T): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<T>((resolve) => {
    timer = setTimeout(() => resolve(fallback), ms);
  });
  return Promise.race([p, late]).finally(() => clearTimeout(timer));
}

/** Heure (ms) du dernier changement signalé pour ce périmètre ; 0 si aucun ou illisible. */
export function changeFloor(scope: ChangeScope): Promise<number> {
  if (!dbConfigured()) return Promise.resolve(0);
  if (!memo || Date.now() - memo.at > SHARE_MS) {
    const value = withTimeout(db().then(readChangeFloors), TIMEOUT_MS, NONE).catch(() => NONE);
    memo = { at: Date.now(), value };
  }
  return memo.value.then((f) => f[scope]);
}
