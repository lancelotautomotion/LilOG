import { notFound } from "next/navigation";
import { AdminLogin } from "@/components/admin/admin-login";
import { CeoDashboard } from "@/components/admin/ceo-dashboard";
import { adminPageContext } from "@/lib/auth/admin-access";
import { consoleDates, parseRangeQuery } from "@/lib/dashboard/range-query";

/* Accès revérifié ici, quel que soit le chemin de la requête : pas de
   session → connexion Google ; session non autorisée → 404. */
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { state, email } = await adminPageContext();
  if (state === "anonymous") return <AdminLogin callbackUrl="/admin/conversion" />;
  if (state !== "admin") notFound();

  const { today, defaultFrom } = consoleDates();
  return (
    <CeoDashboard
      view="conversion"
      initial={parseRangeQuery(await searchParams)}
      email={email}
      today={today}
      defaultFrom={defaultFrom}
    />
  );
}
