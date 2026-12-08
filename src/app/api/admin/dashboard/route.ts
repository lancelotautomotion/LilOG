/* ══════════════════════════════════════════════════════════════
   GET /api/admin/dashboard — données du tableau de bord CEO

   ?range=today|7d|30d|month|custom (&from=AAAA-MM-JJ&to=AAAA-MM-JJ)
   &sections=kpis,funnel,… : seulement ce que la page affiche (toutes
   si absent) ; seules les sources nécessaires sont interrogées.
   &fresh=1 pour ignorer le cache de 60 s (bouton « Actualiser »).

   Réservé à l'admin : `src/proxy.ts` filtre en amont, et la route
   revérifie elle-même. Tout autre appelant reçoit un 404.
   ══════════════════════════════════════════════════════════════ */

import { isAdmin } from "@/lib/auth/admin-access";
import { buildDashboard } from "@/lib/dashboard/build";
import { RANGE_KEYS, resolvePeriod, type RangeKey } from "@/lib/dashboard/periods";
import { isSectionKey, type SectionKey } from "@/lib/dashboard/types";

export const dynamic = "force-dynamic";
/* Jusqu'à quelques dizaines de pages Shopify sur une longue période. */
export const maxDuration = 60;

const PRIVATE = { "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex" };

export async function GET(request: Request) {
  if (!(await isAdmin())) return new Response("Not Found", { status: 404, headers: PRIVATE });

  const url = new URL(request.url);
  const key = url.searchParams.get("range") ?? "7d";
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

  const rawSections = url.searchParams.get("sections");
  let sections: Set<SectionKey> | undefined;
  if (rawSections !== null) {
    const list = rawSections.split(",").filter(Boolean);
    if (list.length === 0 || !list.every(isSectionKey)) {
      return Response.json({ error: "Section inconnue." }, { status: 400, headers: PRIVATE });
    }
    sections = new Set(list as SectionKey[]);
  }

  try {
    const payload = await buildDashboard(period, url.searchParams.get("fresh") === "1", sections);
    return Response.json(payload, { headers: PRIVATE });
  } catch (err) {
    console.error("[admin/dashboard]", err);
    return Response.json({ error: "Le tableau de bord n'a pas pu être calculé." }, { status: 500, headers: PRIVATE });
  }
}
