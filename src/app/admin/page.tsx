import { notFound } from "next/navigation";
import { AdminLogin } from "@/components/admin/admin-login";
import { OverviewView } from "@/components/admin/overview-view";
import { adminPageContext } from "@/lib/auth/admin-access";

/* ══════════════════════════════════════════════════════════════
   /admin — 01 · CEO OVERVIEW, le cockpit quotidien

   Trois issues, décidées côté serveur à chaque requête :
   • pas de session : écran de connexion Google ;
   • session non autorisée : 404, comme si la page n'existait pas ;
   • admin : le cockpit.
   Le proxy (src/proxy.ts) applique la même règle en amont ; cette
   page ne s'y fie pas et revérifie.

   Les anciennes adresses `/admin?range=…` restent valides : le
   cockpit porte sur le mois en cours, les modules par période
   (finance, conversion…) gardent la période choisie.
   ══════════════════════════════════════════════════════════════ */

export default async function AdminPage() {
  const { state, email } = await adminPageContext();
  if (state === "anonymous") return <AdminLogin />;
  if (state !== "admin") notFound();
  return <OverviewView email={email} />;
}
