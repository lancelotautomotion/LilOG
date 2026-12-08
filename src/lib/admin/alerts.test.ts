import { describe, expect, it } from "vitest";
import { healthAlerts } from "@/lib/admin/alerts";
import type { Health } from "@/lib/dashboard/types";

const health = (over: Partial<Health>): Health => ({
  checks: [],
  vitals: null,
  errors: null,
  payments: null,
  cancelledOrders: null,
  ...over,
});

describe("healthAlerts", () => {
  it("rien à signaler quand tout est opérationnel", () => {
    expect(healthAlerts(health({ checks: [{ key: "admin", label: "Admin", status: "ok", detail: "" }] }))).toEqual([]);
  });

  it("une panne passe avant un ralentissement", () => {
    const a = healthAlerts(
      health({
        checks: [
          { key: "redis", label: "Redis", status: "warn", detail: "Réponse lente" },
          { key: "admin", label: "Admin", status: "down", detail: "401" },
          { key: "ga", label: "GA", status: "off", detail: "" },
        ],
      }),
    );
    expect(a.map((x) => [x.key, x.level])).toEqual([
      ["check:admin", "critical"],
      ["check:redis", "warning"],
    ]);
  });

  it("compte les paiements à surveiller et reprend les avertissements", () => {
    const a = healthAlerts(
      health({ payments: [{ name: "#1001", createdAt: 0, total: 10, status: "PENDING" }] }),
      ["Historique limité"],
    );
    expect(a.map((x) => x.title)).toEqual(["1 paiement à surveiller", "Avertissement"]);
  });
});
