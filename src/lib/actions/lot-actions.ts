"use server";

import { adminEmail } from "@/lib/auth/admin-access";
import { dayKey } from "@/lib/dashboard/periods";
import { fetchCatalogue } from "@/lib/dashboard/shopify-data";
import { db, dbConfigured } from "@/lib/db/client";
import { createLot, LotConflictError } from "@/lib/db/lots";
import { gidNumber } from "@/lib/ops/catalogue";
import { allocateLot, validateLot } from "@/lib/ops/lots";

/* ══════════════════════════════════════════════════════════════
   Création d'un lot d'achat depuis la console (module 03)

   Endpoint HTTP public comme toute Server Action, donc à chaque appel :
   session admin relue, lot entièrement revalidé, chaque pièce vérifiée
   dans le catalogue Shopify (et son prix lu là, pas dans la requête).
   La répartition est recalculée ici : l'aperçu du navigateur n'est
   qu'un aperçu. Tout s'écrit dans une seule transaction.
   ══════════════════════════════════════════════════════════════ */

export type CreateLotResult = { ok: true; id: string; pieces: number } | { ok: false; error: string };

type Known = Map<string, { productId: string; priceCents: number | null }>;

async function knownVariants(fresh: boolean): Promise<Known> {
  const { products } = await fetchCatalogue(fresh);
  const known: Known = new Map();
  for (const p of products) {
    for (const v of p.variants) {
      known.set(gidNumber(v.id), {
        productId: gidNumber(p.id),
        priceCents: v.price !== null && Number.isFinite(v.price) ? Math.round(v.price * 100) : null,
      });
    }
  }
  return known;
}

export async function createPurchaseLot(input: unknown): Promise<CreateLotResult> {
  const email = await adminEmail();
  if (!email) return { ok: false, error: "Accès refusé." };
  if (!dbConfigured()) return { ok: false, error: "Base interne non configurée : création impossible pour l'instant." };

  const checked = validateLot(input, dayKey(Date.now()));
  if ("error" in checked) return { ok: false, error: checked.error };
  const { lot } = checked;

  let known: Known;
  try {
    known = await knownVariants(false);
    if (lot.items.some((i) => known.get(i.variantId)?.productId !== i.productId)) known = await knownVariants(true);
  } catch {
    return { ok: false, error: "Catalogue Shopify injoignable : réessayer dans un instant." };
  }
  if (lot.items.some((i) => known.get(i.variantId)?.productId !== i.productId)) {
    return { ok: false, error: "Une pièce de la sélection est introuvable dans le catalogue Shopify." };
  }

  const parts = allocateLot(
    lot.totalCents + lot.feesCents,
    lot.items.map((i) => ({ ...i, priceCents: known.get(i.variantId)?.priceCents ?? null })),
    lot.allocation,
  );
  if (!parts) return { ok: false, error: "Répartition au prix impossible : une pièce n'a pas de prix de vente." };

  try {
    const id = await createLot(await db(), lot, parts, email);
    return { ok: true, id, pieces: lot.items.length };
  } catch (err) {
    if (err instanceof LotConflictError) {
      const n = err.variantIds.length;
      return {
        ok: false,
        error: `${n} pièce${n > 1 ? "s" : ""} déjà rattachée${n > 1 ? "s" : ""} à un autre lot : rien n'a été créé.`,
      };
    }
    console.error("[lot-actions]", err);
    return { ok: false, error: "La base interne n'a pas pu enregistrer : rien n'a été créé, réessayer." };
  }
}
