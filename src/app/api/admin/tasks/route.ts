/* ══════════════════════════════════════════════════════════════
   GET /api/admin/tasks — données du module 06 · Task Manager

   Lire les tâches les aligne sur le catalogue (création, fermeture
   automatique, réouverture) : opération idempotente, qui n'écrit rien
   quand rien n'a changé. &fresh=1 relit Shopify sans cache.

   Réservé à l'admin : `src/proxy.ts` filtre en amont, et la route
   revérifie elle-même. Tout autre appelant reçoit un 404.
   ══════════════════════════════════════════════════════════════ */

import { buildTasks } from "@/lib/admin/tasks";
import { isAdmin } from "@/lib/auth/admin-access";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const PRIVATE = { "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex" };

export async function GET(request: Request) {
  if (!(await isAdmin())) return new Response("Not Found", { status: 404, headers: PRIVATE });
  const fresh = new URL(request.url).searchParams.get("fresh") === "1";
  try {
    return Response.json(await buildTasks(fresh), { headers: PRIVATE });
  } catch (err) {
    console.error("[admin/tasks]", err);
    return Response.json({ error: "Les tâches n'ont pas pu être calculées." }, { status: 500, headers: PRIVATE });
  }
}
