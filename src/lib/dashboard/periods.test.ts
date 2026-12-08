import { describe, expect, it } from "vitest";
import { addDays, bucketIndex, dayKey, isDay, parisMidnight, resolvePeriod } from "@/lib/dashboard/periods";

describe("heure de Paris", () => {
  it("minuit à Paris, hiver (UTC+1) et été (UTC+2)", () => {
    expect(new Date(parisMidnight("2026-12-08")).toISOString()).toBe("2026-12-07T23:00:00.000Z");
    expect(new Date(parisMidnight("2026-07-14")).toISOString()).toBe("2026-07-13T22:00:00.000Z");
  });

  it("une commande à 0 h 30 heure de Paris appartient au jour de Paris", () => {
    expect(dayKey(Date.parse("2026-12-07T23:30:00Z"))).toBe("2026-12-08");
  });

  it("valide les dates calendaires", () => {
    expect(isDay("2026-02-28")).toBe(true);
    expect(isDay("2026-02-31")).toBe(false);
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
  });
});

describe("resolvePeriod", () => {
  const now = Date.parse("2026-12-08T14:30:00Z"); // 15 h 30 à Paris

  it("7 derniers jours : 7 jours de Paris, comparés aux 7 précédents arrêtés à la même heure", () => {
    const p = resolvePeriod({ key: "7d" }, now)!;
    expect(p.days).toEqual(["2026-12-02", "2026-12-03", "2026-12-04", "2026-12-05", "2026-12-06", "2026-12-07", "2026-12-08"]);
    expect(p.prevDays[0]).toBe("2026-11-25");
    expect(p.prevDays).toHaveLength(7);
    expect(p.end).toBe(now);
    expect(p.prevEnd - p.prevStart).toBe(p.end - p.start);
  });

  it("ce mois-ci : du 1er à aujourd'hui", () => {
    const p = resolvePeriod({ key: "month" }, now)!;
    expect(p.days[0]).toBe("2026-12-01");
    expect(p.days.at(-1)).toBe("2026-12-08");
    expect(p.prevDays[0]).toBe("2026-11-01");
  });

  it("rejette une plage personnalisée inversée ou trop longue", () => {
    expect(resolvePeriod({ key: "custom", from: "2026-12-05", to: "2026-12-01" }, now)).toBeNull();
    expect(resolvePeriod({ key: "custom", from: "2024-01-01", to: "2026-12-01" }, now)).toBeNull();
  });

  it("aujourd'hui : un créneau par heure écoulée", () => {
    const p = resolvePeriod({ key: "today" }, now)!;
    expect(p.granularity).toBe("hour");
    expect(p.buckets).toHaveLength(16);
    expect(bucketIndex(p, Date.parse("2026-12-08T09:10:00Z"))).toBe(10);
  });
});
