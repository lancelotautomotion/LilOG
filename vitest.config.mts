import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

/* Tests des calculs du tableau de bord et de la couche interne.
   Fonctions pures uniquement par défaut : aucun appel Shopify, aucun
   réseau. Les tests qui demandent une base Postgres ne tournent que si
   TEST_DATABASE_URL est posé (jamais en production, jamais sur Vercel). */
export default defineConfig({
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
      /* `server-only` lève une erreur hors du bundle serveur de Next :
         dans les tests, c'est un module vide. */
      "server-only": fileURLToPath(new URL("./src/test/server-only-stub.ts", import.meta.url)),
    },
  },
  test: {
    include: ["src/**/*.test.ts"],
    environment: "node",
  },
});
