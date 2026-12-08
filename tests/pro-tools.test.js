// J.7 (D151): CSV export, NBP rate, CPC in złoty, shared phrases.
import { describe, expect, it, vi } from "vitest";
import { csvCell, csvName, localStamp, toCsv } from "@/lib/csv.js";
import { moneyFromUsd, parseNbpRate } from "@/lib/fx.js";
import { phraseOverlaps } from "@/lib/overview.js";
import { queryKey } from "@/lib/gates.js";

describe("csv", () => {
  it("uses a decimal comma and quotes separators", () => {
    expect(csvCell(2.4)).toBe("2,4");
    expect(csvCell(1300)).toBe("1300");
    expect(csvCell(null)).toBe("");
    expect(csvCell("a;b")).toBe('"a;b"');
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(csvCell("line\nbreak")).toBe('"line\nbreak"');
  });

  it("defuses formulas", () => {
    expect(csvCell("=HYPERLINK(1)")).toBe("'=HYPERLINK(1)");
    expect(csvCell("+48 600")).toBe("'+48 600");
    expect(csvCell("-5")).toBe("'-5");
    expect(csvCell("@x")).toBe("'@x");
    expect(csvCell(-5)).toBe("-5");
  });

  it("starts with a BOM and ends lines with CRLF", () => {
    const out = toCsv(["Fraza", "CPC (zł)"], [["kościół", 1.25]]);
    expect(out).toBe("﻿Fraza;CPC (zł)\r\nkościół;1,25\r\n");
  });

  it("names the file after the site and day", () => {
    const now = new Date("2026-12-08T10:00:00Z");
    expect(csvName("lifehousepoznan.pl", "artykuly", now)).toBe(
      "lifehousepoznan-pl-artykuly-2026-12-08.csv",
    );
    expect(csvName("", "artykuly", now)).toBe("artykuly-2026-12-08.csv");
  });

  it("writes dates in the site's time zone", () => {
    expect(localStamp(new Date("2026-12-17T08:00:00Z"), "Europe/Warsaw")).toBe("2026-12-17 09:00");
    expect(localStamp(null, "Europe/Warsaw")).toBeNull();
  });
});

describe("fx", () => {
  it("reads the NBP answer", () => {
    const body = {
      table: "A",
      currency: "dolar amerykański",
      code: "USD",
      rates: [{ no: "238/A/NBP/2026", effectiveDate: "2026-12-08", mid: 4.0913 }],
    };
    expect(parseNbpRate(body)).toEqual({ rateDate: "2026-12-08", rate: 4.0913 });
    expect(parseNbpRate({ ...body, code: "EUR" })).toBeNull();
    expect(parseNbpRate({ ...body, rates: [{ effectiveDate: "2026-12-08", mid: 0 }] })).toBeNull();
    expect(parseNbpRate({})).toBeNull();
  });

  it("converts CPC to złoty, or keeps USD without a rate", () => {
    expect(moneyFromUsd("0.50", 4)).toEqual({ amount: 2, currency: "PLN" });
    expect(moneyFromUsd(0.5, null)).toEqual({ amount: 0.5, currency: "USD" });
    expect(moneyFromUsd(null, 4)).toBeNull();
    expect(moneyFromUsd("abc", 4)).toBeNull();
  });
});

describe("refreshUsdPln", () => {
  it("logs the call and stores the rate", async () => {
    vi.resetModules();
    const calls = [];
    vi.doMock("@/lib/costs.js", () => ({
      withApiCall: async (meta, fn) => {
        calls.push(meta);
        return (await fn({ apiCallId: "x" })).result;
      },
    }));
    const { refreshUsdPln } = await import("@/lib/fx.js");
    const stored = [];
    const db = {
      insert: () => ({
        values: (v) => {
          stored.push(v);
          return { onConflictDoUpdate: async () => {} };
        },
      }),
    };
    const fetchImpl = async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        code: "USD",
        rates: [{ effectiveDate: "2026-12-08", mid: 4.0913 }],
      }),
    });
    const got = await refreshUsdPln({ jobId: "j1", fetchImpl, db });
    expect(got).toEqual({ rateDate: "2026-12-08", rate: 4.0913 });
    expect(calls[0]).toMatchObject({ provider: "other", costScope: "internal", pgbossJobId: "j1" });
    expect(stored[0]).toMatchObject({ base: "USD", quote: "PLN", rate: "4.0913", source: "nbp" });
    vi.doUnmock("@/lib/costs.js");
  });

  it("throws on an HTTP error so the job retries", async () => {
    vi.resetModules();
    vi.doMock("@/lib/costs.js", () => ({
      withApiCall: async (meta, fn) => (await fn({})).result,
    }));
    const { refreshUsdPln } = await import("@/lib/fx.js");
    const fetchImpl = async () => ({ ok: false, status: 404 });
    await expect(refreshUsdPln({ fetchImpl, db: {} })).rejects.toThrow("NBP HTTP 404");
    vi.doUnmock("@/lib/costs.js");
  });
});

describe("phraseOverlaps", () => {
  const topic = (id, primary, secondary = [], over = {}) => ({
    id,
    status: "scheduled",
    primaryKeyword: primary,
    primaryQueryKey: queryKey(primary),
    customerTitle: `Tytuł ${id}`,
    job: { primary_keyword: primary, secondary_keywords: secondary },
    articleStatus: null,
    ...over,
  });

  it("flags a main phrase that is another topic's secondary phrase", () => {
    const { byKey, byItem } = phraseOverlaps([
      topic("a", "dary duchowe", ["dary ducha świętego"]),
      topic("b", "dary ducha świętego"),
    ]);
    expect([...byKey.values()]).toEqual([
      {
        keyword: "dary ducha świętego",
        topics: [
          { id: "a", title: "Tytuł a" },
          { id: "b", title: "Tytuł b" },
        ],
      },
    ]);
    expect(byItem.get("a")).toEqual([
      { keyword: "dary ducha świętego", others: [{ id: "b", title: "Tytuł b" }] },
    ]);
    expect(byItem.get("b")[0].others).toEqual([{ id: "a", title: "Tytuł a" }]);
  });

  it("flags two topics with the same main phrase (own topics)", () => {
    const { byKey } = phraseOverlaps([topic("a", "Serwis pieca"), topic("b", "serwis pieca")]);
    expect(byKey.size).toBe(1);
  });

  it("ignores shared secondary phrases only", () => {
    const { byKey } = phraseOverlaps([
      topic("a", "serwis pieca", ["cena przeglądu"]),
      topic("b", "montaż pieca", ["cena przeglądu"]),
    ]);
    expect(byKey.size).toBe(0);
  });

  it("ignores topics that are no longer live", () => {
    const { byKey } = phraseOverlaps([
      topic("a", "serwis pieca"),
      topic("b", "serwis pieca", [], { articleStatus: "failed" }),
      topic("c", "serwis pieca", [], { status: "skipped" }),
    ]);
    expect(byKey.size).toBe(0);
  });
});
