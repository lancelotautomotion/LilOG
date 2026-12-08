/* ══════════════════════════════════════════════════════════════
   GET /api/admin/finance — données du module 03 · Finance

   ?range=today|7d|30d|month|custom (&from=AAAA-MM-JJ&to=AAAA-MM-JJ)
   &fresh=1 pour ignorer le cache (bouton « Actualiser »).

   Réservé à l'admin : `src/proxy.ts` filtre en amont, et la route
   revérifie elle-même. Tout autre appelant reçoit un 404.
   ══════════════════════════════════════════════════════════════ */

import { buildFinance } from "@/lib/admin/finance";
import { isAdmin } from "@/lib/auth/admin-access";
import { RANGE_KEYS, resolvePeriod, type RangeKey } from "@/lib/dashboard/periods";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const PRIVATE = { "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex" };

export async function GET(request: Request) {
  if (!(await isAdmin())) return new Response("Not Found", { status: 404, headers: PRIVATE });

  const url = new URL(request.url);
  const key = url.searchParams.get("range") ?? "month";
  if (!(RANGE_KEYS as readonly string[]).includes(key)) {
    return Response.json({ error: "Période inconnue." }, { status: 400, headers: PRIVATE });
  }
  const period = resolvePeriod({
    key: key as RangeKey,
    from: url.searchParams.get("from") ?? undefined,
    to: url.searchParams.get("to") ?? undefined,
  });
  if (!period) {
    return Response.json(
      { error: "Plage invalide : dates AAAA-MM-JJ, début avant fin, 366 jours au plus." },
      { status: 400, headers: PRIVATE },
    );
  }

  try {
    const payload = await buildFinance(period, url.searchParams.get("fresh") === "1");
    return Response.json(payload, { headers: PRIVATE });
  } catch (err) {
    console.error("[admin/finance]", err);
    return Response.json({ error: "Les finances n'ont pas pu être calculées." }, { status: 500, headers: PRIVATE });
  }
}
