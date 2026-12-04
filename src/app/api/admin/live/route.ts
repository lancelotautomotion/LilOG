/* ══════════════════════════════════════════════════════════════
   GET /api/admin/live — visiteurs actifs sur les 5 dernières minutes

   Interrogée toutes les 15 s par le tableau de bord tant que l'onglet
   est visible. Deux commandes Redis, aucune requête Shopify.
   Réservé à l'admin (voir /api/admin/dashboard).
   ══════════════════════════════════════════════════════════════ */

import { isAdmin } from "@/lib/auth/admin-access";
import { storeConfigured } from "@/lib/dashboard/redis";
import { readLive } from "@/lib/dashboard/traffic-store";
import type { LivePayload } from "@/lib/dashboard/types";

export const dynamic = "force-dynamic";

const PRIVATE = { "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex" };

export async function GET() {
  if (!(await isAdmin())) return new Response("Not Found", { status: 404, headers: PRIVATE });

  const at = Date.now();
  let payload: LivePayload;
  if (!storeConfigured()) {
    payload = {
      at,
      state: {
        status: "unconfigured",
        message: "Mesure first-party non configurée : ajouter Upstash Redis depuis Vercel (Storage), puis redéployer.",
      },
    };
  } else {
    try {
      payload = { at, state: { status: "ok", data: await readLive(at) } };
    } catch (err) {
      console.error("[admin/live]", err);
      payload = { at, state: { status: "error", message: "Redis n'a pas répondu." } };
    }
  }
  return Response.json(payload, { headers: PRIVATE });
}
