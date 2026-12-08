import type { Metadata } from "next";

/* ══════════════════════════════════════════════════════════════
   /admin — CEO_CONSOLE.EXE

   Ce gabarit ne pose que les métadonnées communes. Il ne protège
   rien : chaque page revérifie l'accès elle-même
   (@/lib/auth/admin-access), en plus du filtre de src/proxy.ts.
   ══════════════════════════════════════════════════════════════ */

export const metadata: Metadata = {
  title: "Pilotage · Lil'OG",
  robots: { index: false, follow: false, nocache: true },
};

export default function AdminLayout({ children }: { children: React.ReactNode }) {
  return children;
}
