import { notFound } from "next/navigation";
import { AdminLogin } from "@/components/admin/admin-login";
import { ProductView } from "@/components/admin/product-view";
import { loadProductDetail } from "@/lib/admin/product-detail";
import { adminPageContext } from "@/lib/auth/admin-access";

/* 02 · une pièce : coûts d'achat et historique des saisies. Accès
   revérifié ici, quel que soit le chemin de la requête. */
export default async function Page({ params }: { params: Promise<{ productId: string }> }) {
  const { productId } = await params;
  if (!/^\d{1,20}$/.test(productId)) notFound();
  const { state, email } = await adminPageContext();
  if (state === "anonymous") return <AdminLogin callbackUrl={`/admin/stock/${productId}`} />;
  if (state !== "admin") notFound();
  return <ProductView email={email} detail={await loadProductDetail(productId)} />;
}
