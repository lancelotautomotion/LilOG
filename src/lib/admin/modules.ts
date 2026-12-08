/* ══════════════════════════════════════════════════════════════
   MODULES.INI — les huit modules de CEO_CONSOLE.EXE

   Une seule liste, lue par la barre de navigation et par chaque page :
   le numéro, le nom et l'adresse d'un module ne sont écrits qu'ici.
   `periodic` : le module dépend de la période choisie (CA, trafic…) ;
   la navigation garde alors la période d'un module à l'autre.
   ══════════════════════════════════════════════════════════════ */

export type ModuleKey =
  | "overview"
  | "stock"
  | "finance"
  | "catalogue"
  | "conversion"
  | "tasks"
  | "customers"
  | "health";

export interface ConsoleModule {
  key: ModuleKey;
  n: string;
  label: string;
  /** Libellé court de la barre de navigation. */
  short: string;
  icon: string;
  href: string;
  periodic: boolean;
}

export const MODULES: readonly ConsoleModule[] = [
  { key: "overview", n: "01", label: "CEO OVERVIEW", short: "Cockpit", icon: "💾", href: "/admin", periodic: false },
  { key: "stock", n: "02", label: "INVENTORY & STOCK", short: "Stock", icon: "📦", href: "/admin/stock", periodic: false },
  { key: "finance", n: "03", label: "FINANCE & PROFITABILITY", short: "Finance", icon: "💶", href: "/admin/finance", periodic: true },
  { key: "catalogue", n: "04", label: "CATALOGUE & MERCHANDISING", short: "Catalogue", icon: "🏆", href: "/admin/catalogue", periodic: true },
  { key: "conversion", n: "05", label: "CONVERSION & ACQUISITION", short: "Conversion", icon: "🔻", href: "/admin/conversion", periodic: true },
  { key: "tasks", n: "06", label: "TASK MANAGER", short: "Tâches", icon: "✅", href: "/admin/taches", periodic: false },
  { key: "customers", n: "07", label: "CUSTOMERS & RETENTION", short: "Clientes", icon: "💗", href: "/admin/clients", periodic: true },
  { key: "health", n: "08", label: "SYSTEM HEALTH", short: "Santé", icon: "🩺", href: "/admin/sante", periodic: true },
];

export function moduleOf(key: ModuleKey): ConsoleModule {
  return MODULES.find((m) => m.key === key) as ConsoleModule;
}
