import type { Health } from "@/lib/dashboard/types";

/* ══════════════════════════════════════════════════════════════
   ALERTS.SYS — alertes prioritaires du cockpit

   Dérivées de ce que les modules savent déjà (santé technique,
   paiements, avertissements) : aucune nouvelle source, aucun seuil
   inventé. Fonction pure, testée.
   ══════════════════════════════════════════════════════════════ */

export type AlertLevel = "critical" | "warning";

export interface Alert {
  key: string;
  level: AlertLevel;
  title: string;
  detail: string;
  href: string;
}

export function healthAlerts(health: Health | undefined, notices: string[] = []): Alert[] {
  const out: Alert[] = [];
  for (const c of health?.checks ?? []) {
    if (c.status === "down") {
      out.push({ key: `check:${c.key}`, level: "critical", title: `${c.label} en panne`, detail: c.detail, href: "/admin/sante" });
    } else if (c.status === "warn") {
      out.push({ key: `check:${c.key}`, level: "warning", title: c.label, detail: c.detail, href: "/admin/sante" });
    }
  }
  const payments = health?.payments?.length ?? 0;
  if (payments > 0) {
    out.push({
      key: "payments",
      level: "warning",
      title: `${payments} paiement${payments > 1 ? "s" : ""} à surveiller`,
      detail: "En attente, autorisé sans capture, annulé ou expiré.",
      href: "/admin/sante",
    });
  }
  for (const n of notices) out.push({ key: `notice:${n}`, level: "warning", title: "Avertissement", detail: n, href: "/admin/sante" });
  return sortAlerts(out);
}

export function sortAlerts(alerts: Alert[]): Alert[] {
  const rank: Record<AlertLevel, number> = { critical: 0, warning: 1 };
  return [...alerts].sort((a, b) => rank[a.level] - rank[b.level]);
}
