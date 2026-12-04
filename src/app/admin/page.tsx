import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { adminState } from "@/lib/auth/admin-access";
import { decodeSessionJwt } from "@/lib/auth/session-jwt";
import { headers } from "next/headers";
import { AdminLogin } from "@/components/admin/admin-login";
import { CeoDashboard, type RangeQuery } from "@/components/admin/ceo-dashboard";
import { RANGE_KEYS, addDays, dayKey, isDay, type RangeKey } from "@/lib/dashboard/periods";

/* ══════════════════════════════════════════════════════════════
   /admin — tableau de bord CEO

   Trois issues, décidées côté serveur à chaque requête :
   • pas de session : écran de connexion Google ;
   • session non autorisée : 404, comme si la page n'existait pas ;
   • admin : le tableau de bord.
   Le proxy (src/proxy.ts) applique la même règle en amont ; cette
   page ne s'y fie pas et revérifie.
   ══════════════════════════════════════════════════════════════ */

export const metadata: Metadata = {
  title: "Pilotage · Lil'OG",
  robots: { index: false, follow: false, nocache: true },
};

/** Date du jour à Paris, au moment de la requête. */
function parisToday(): string {
  return dayKey(Date.now());
}

export default async function AdminPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const state = await adminState();
  if (state === "anonymous") return <AdminLogin />;
  if (state !== "admin") notFound();

  const sp = await searchParams;
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
  const key = one(sp.range);
  const from = one(sp.from);
  const to = one(sp.to);
  const initial: RangeQuery =
    key === "custom" && isDay(from) && isDay(to)
      ? { key: "custom", from, to }
      : (RANGE_KEYS as readonly string[]).includes(key ?? "") && key !== "custom"
        ? { key: key as RangeKey }
        : { key: "7d" };

  /* Seule l'adresse est passée au client (bulle d'aide du bouton de
     déconnexion) : rien d'autre du JWT ne quitte le serveur. */
  const token = await decodeSessionJwt((await headers()).get("cookie"));
  const email = typeof token?.email === "string" ? token.email : "";

  const today = parisToday();
  return <CeoDashboard initial={initial} email={email} today={today} defaultFrom={addDays(today, -13)} />;
}
