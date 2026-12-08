import { describe, expect, it } from "vitest";
import { band, extractAddress, fmtBrier, fmtCountdown, fmtMove, fmtMultiple, fmtProb, fmtUsd, niceTicks } from "./format";

const ADDR = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM";

describe("fmtProb", () => {
  it.each([
    [0, "<0.01%"],
    [0.094, "9.4%"],
    [0.0006, "0.06%"],
    [0.0092, "0.92%"],
    [0.00004, "<0.01%"],
    [0.27, "27%"],
    [0.999, ">99%"],
    [1, "100%"],
  ])("%s → %s", (p, out) => expect(fmtProb(p)).toBe(out));
});

describe("fmtBrier", () => {
  it("always prints three decimals", () => {
    expect(fmtBrier(0.0006)).toBe("0.001");
    expect(fmtBrier(0.02667)).toBe("0.027");
    expect(fmtBrier(null)).toBe("—");
  });
});

describe("fmtMultiple", () => {
  it("shows how much riskier the event window is", () => expect(fmtMultiple(0.094, 0.0006)).toBe("157×"));
  it("hides the multiple when both sides print as <0.01%", () => expect(fmtMultiple(0.00002, 0.0000001)).toBeNull());
  it("hides near-equal windows", () => expect(fmtMultiple(0.44, 0.4)).toBeNull());
});

describe("band", () => {
  it("never relies on one cut", () => {
    expect(band(0.005)).toBe("calm");
    expect(band(0.02)).toBe("watch");
    expect(band(0.094)).toBe("danger");
    expect(band(0.3)).toBe("critical");
  });
});

describe("extractAddress", () => {
  it("accepts a bare key", () => expect(extractAddress(`  ${ADDR}\n`)).toBe(ADDR));
  it("pulls the key out of an explorer link", () => expect(extractAddress(`https://solscan.io/account/${ADDR}?cluster=mainnet`)).toBe(ADDR));
  it("rejects junk", () => expect(extractAddress("hello world")).toBeNull());
});

describe("misc", () => {
  it("formats signed moves and money", () => {
    expect(fmtMove(-0.0306)).toBe("−3.06%");
    expect(fmtMove(0.018)).toBe("+1.8%");
    expect(fmtUsd(-306)).toBe("−$306");
    expect(fmtUsd(81, { sign: true, cents: true })).toBe("+$81.00");
  });
  it("formats countdowns", () => {
    expect(fmtCountdown(((1 * 24 + 2) * 3600 + 3 * 60 + 4) * 1000)).toBe("1d 02:03:04");
    expect(fmtCountdown(-65_000)).toBe("+00:01:05");
  });
});

describe("fmtUsdCompact", () => {
  it("drops trailing .0", async () => {
    const { fmtUsdCompact } = await import("./format");
    expect(fmtUsdCompact(730_000)).toBe("$730K");
    expect(fmtUsdCompact(2_118_000)).toBe("$2.1M");
  });
});

describe("fmtLiqMove", () => {
  it("signs by side, says none for unreachable longs and caps absurd shorts", async () => {
    const { fmtLiqMove, unreachable } = await import("./format");
    expect(fmtLiqMove("long", 0.0306)).toBe("−3.06%");
    expect(fmtLiqMove("short", 0.0303)).toBe("+3.03%");
    expect(fmtLiqMove("long", 1.19)).toBe("none");
    expect(unreachable("long", 1)).toBe(true);
    expect(unreachable("short", 5)).toBe(false);
    expect(fmtLiqMove("short", 3.82)).toBe("+382%");
    expect(fmtLiqMove("short", 332)).toBe(">+999%");
  });
});

describe("fmtUsdCompact and plural", () => {
  it("keeps small notionals readable and pluralises counts", async () => {
    const { fmtUsdCompact, plural } = await import("./format");
    expect(fmtUsdCompact(0.4)).toBe("$0.40");
    expect(fmtUsdCompact(10.6)).toBe("$11");
    expect(fmtUsdCompact(219.4)).toBe("$219");
    expect(fmtUsdCompact(8_551_492)).toBe("$8.6M");
    expect(plural(1, "position")).toBe("1 position");
    expect(plural(521, "position")).toBe("521 positions");
  });
});

describe("niceTicks", () => {
  it("labels round prices inside the range", () => {
    expect(niceTicks(52.1, 98.3).map((t) => t.label)).toEqual(["60", "70", "80", "90"]);
    expect(niceTicks(1.0712, 1.0954).map((t) => t.label)).toEqual(["1.075", "1.080", "1.085", "1.090", "1.095"]);
    expect(niceTicks(45_120, 52_870).map((t) => t.label)).toEqual(["46,000", "48,000", "50,000", "52,000"]);
  });
  it("every tick sits inside the range, and a flat or broken range gives none", () => {
    for (const [lo, hi] of [[0.00213, 0.00291], [123.4, 129.9], [0.5, 9.5]] as const) {
      const t = niceTicks(lo, hi);
      expect(t.length).toBeGreaterThanOrEqual(2);
      for (const x of t) expect(x.value >= lo && x.value <= hi).toBe(true);
    }
    expect(niceTicks(5, 5)).toEqual([]);
    expect(niceTicks(Number.NaN, 1)).toEqual([]);
  });
});
