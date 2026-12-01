import { HomeShell } from "@/components/home-shell";
import { getChristmasPicks, getLounaPicks } from "@/lib/shopify/products";

/**
 * L'accueil (LIL_OG_DESKTOP.EXE) ne présente pas de grille de produits
 * classique : les pièces se découvrent surtout par la Dressing Machine ou
 * par les dossiers de FILE_EXPLORER.SYS, qui pointent sur
 * /category/[handle]. Seules les rangées LOUNA_PICKS.EXE et
 * CHRISTMAS_PICKS.EXE interrogent Shopify (tags `louna-pick` et `noel`).
 */
export default async function Home() {
  const [highlights, christmas] = await Promise.all([
    getLounaPicks().catch(() => []),
    getChristmasPicks().catch(() => []),
  ]);
  return <HomeShell highlights={highlights} christmas={christmas} />;
}
