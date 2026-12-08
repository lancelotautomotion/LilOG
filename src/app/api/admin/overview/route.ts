/* ══════════════════════════════════════════════════════════════
   GET /api/admin/overview — chiffres du cockpit (module 01)

   &fresh=1 pour ignorer les caches (bouton « Actualiser »).
   Réservé à l'admin : `src/proxy.ts` filtre en amont, et la route
   revérifie elle-même. Tout autre appelant reçoit un 404.
   ══════════════════════════════════════════════════════════════ */

import { isAdmin } from "@/lib/auth/admin-access";
import { buildOverview } from "@/lib/admin/overview";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const PRIVATE = { "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex" };

export async function GET(request: Request) {
  if (!(await isAdmin())) return new Response("Not Found", { status: 404, headers: PRIVATE });
  const fresh = new URL(request.url).searchParams.get("fresh") === "1";
  try {
    return Response.json(await buildOverview(fresh), { headers: PRIVATE });
  } catch (err) {
    console.error("[admin/overview]", err);
    return Response.json({ error: "Le cockpit n'a pas pu être calculé." }, { status: 500, headers: PRIVATE });
  }
}
