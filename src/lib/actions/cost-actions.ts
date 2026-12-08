"use server";

import { adminEmail } from "@/lib/auth/admin-access";
import { db, dbConfigured } from "@/lib/db/client";
import { recordCosts } from "@/lib/db/costs";
import { fetchCatalogue } from "@/lib/dashboard/shopify-data";
import { gidNumber } from "@/lib/ops/catalogue";
import { validateCostEntries } from "@/lib/ops/costs";

/* ══════════════════════════════════════════════════════════════
   Saisie des coûts d'achat depuis la console (module 02)

   Une Server Action est un endpoint HTTP public : avoir été rendue dans
   une page admin ne prouve rien sur l'appelant. D'où, à chaque appel :
   1. la session est relue et doit être celle d'une admin ;
   2. chaque champ est revalidé (identifiants, montant, motif, note) ;
   3. chaque pièce doit exister dans le catalogue Shopify, rattachée à
      la fiche annoncée : on n'écrit pas de coût pour une variante
      inventée.
   L'écriture ne fait qu'ajouter au registre : rien n'est modifié ni
   supprimé, et une valeur identique au coût courant n'est pas réécrite.
   ══════════════════════════════════════════════════════════════ */

export type SaveCostsResult =
  | { ok: true; saved: number; unchanged: number; rejected: number }
  | { ok: false; error: string };

async function knownVariants(fresh: boolean): Promise<Map<string, string>> {
  const { products } = await fetchCatalogue(fresh);
  const known = new Map<string, string>();
  for (const p of products) for (const v of p.variants) known.set(gidNumber(v.id), gidNumber(p.id));
  return known;
}

export async function saveCosts(input: unknown): Promise<SaveCostsResult> {
  const email = await adminEmail();
  if (!email) return { ok: false, error: "Accès refusé." };
  if (!dbConfigured()) return { ok: false, error: "Base interne non configurée : saisie impossible pour l'instant." };

  const { entries, rejected } = validateCostEntries(input);
  if (entries.length === 0) return { ok: false, error: rejected[0]?.reason ?? "Aucun coût à enregistrer." };

  let known: Map<string, string>;
  try {
    known = await knownVariants(false);
    /* Une fiche créée depuis la dernière lecture du catalogue (cache de
       10 min) : une relecture, une seule, avant de la déclarer inconnue. */
    if (entries.some((e) => known.get(e.variantId) !== e.productId)) known = await knownVariants(true);
  } catch {
    return { ok: false, error: "Catalogue Shopify injoignable : réessayer dans un instant." };
  }
  const valid = entries.filter((e) => known.get(e.variantId) === e.productId);
  if (valid.length === 0) return { ok: false, error: "Pièce introuvable dans le catalogue Shopify." };

  try {
    const { saved, unchanged } = await recordCosts(await db(), valid, email);
    return { ok: true, saved, unchanged, rejected: rejected.length + entries.length - valid.length };
  } catch (err) {
    console.error("[cost-actions]", err);
    return { ok: false, error: "La base interne n'a pas pu enregistrer : rien n'a été modifié, réessayer." };
  }
}
