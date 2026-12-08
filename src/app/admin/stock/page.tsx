import { notFound } from "next/navigation";
import { AdminLogin } from "@/components/admin/admin-login";
import { StockView } from "@/components/admin/stock-view";
import { adminPageContext } from "@/lib/auth/admin-access";
import { parseStockFilter } from "@/lib/ops/stock-filter";

/* 02 · INVENTORY & STOCK. Accès revérifié ici, quel que soit le chemin
   de la requête : pas de session → connexion Google ; session non
   autorisée → 404. */
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { state, email } = await adminPageContext();
  if (state === "anonymous") return <AdminLogin callbackUrl="/admin/stock" />;
  if (state !== "admin") notFound();
  return <StockView email={email} initial={parseStockFilter(await searchParams)} />;
}
