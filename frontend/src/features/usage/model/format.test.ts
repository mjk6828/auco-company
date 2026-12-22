import { describe, expect, it } from "vitest";
import type { DayRow, Totals } from "../types";
import { dayBars, limitLine, money, pair, readAlert, resetsAt, runParts, shareOf, tokens, weekEstimate } from "./format";

const T = (cost: number, tok = 0): Totals => ({
  cost_usd: cost,
  tokens: tok,
  input_tokens: 0,
  output_tokens: 0,
  cache_read_tokens: 0,
  cache_write_tokens: 0,
  count: 1,
  inexact: 0,
  no_cost: 0,
});

describe("money and tokens", () => {
  it("says an estimate, small and big", () => {
    expect(money(0)).toBe("$0");
    expect(money(Number.NaN)).toBe("$0");
    expect(money(0.0004)).toBe("약 $0.001 미만");
    expect(money(0.0123)).toBe("약 $0.01");
    expect(money(0.004)).toBe("약 $0.004");
    expect(money(1.5)).toBe("약 $1.50");
    expect(money(1234.4)).toBe("약 $1,234");
  });
  it("shortens tokens", () => {
    expect(tokens(950)).toBe("950");
    expect(tokens(45200)).toBe("45.2K");
    expect(tokens(1000)).toBe("1K");
    expect(tokens(123_456)).toBe("123K");
    expect(tokens(2_500_000)).toBe("2.5M");
    expect(tokens(-3)).toBe("0");
  });
  it("puts both side by side", () => {
    expect(pair(T(0.12, 45200))).toBe("약 $0.12 · 토큰 45.2K");
  });
});

describe("days", () => {
  it("stacks kinds in a fixed order against the tallest day", () => {
    const days: DayRow[] = [
      { date: "2026-12-21", totals: T(0.2), by_kind: { recipe: 0.1, order: 0.1 } },
      { date: "2026-12-22", totals: T(0.1), by_kind: { draft: 0.1, path: 0 } },
      { date: "2026-12-23", totals: T(0), by_kind: {} },
    ];
    const bars = dayBars(days);
    expect(bars[0]).toEqual({
      date: "2026-12-21",
      label: "12/21",
      total: 0.2,
      parts: [
        { kind: "order", share: 0.5 },
        { kind: "recipe", share: 0.5 },
      ],
    });
    expect(bars[1].parts).toEqual([{ kind: "draft", share: 0.5 }]);
    expect(bars[2].parts).toEqual([]);
  });
});

describe("limits", () => {
  it("names the windows it knows and keeps others as they are", () => {
    expect(
      limitLine([
        { name: "five_hour", used: 0.05, resets_at: null },
        { name: "seven_day", used: 0.174, resets_at: null },
        { name: "weekly_x", used: 1, resets_at: null },
      ]),
    ).toBe("5시간 5% · 7일 17% · weekly_x 100%");
  });
  it("shows the reset time, with the date when not today", () => {
    const now = new Date(2026, 11, 22, 10, 0);
    expect(resetsAt(new Date(2026, 11, 22, 15, 0).toISOString(), now)).toMatch(/3:00/);
    expect(resetsAt(new Date(2026, 11, 24, 15, 0).toISOString(), now)).toMatch(/^12\/24 /);
    expect(resetsAt(null, now)).toBe("");
    expect(resetsAt("nope", now)).toBe("");
  });
});

describe("recipes", () => {
  it("estimates a week from turned-on schedules only", () => {
    expect(weekEstimate(0.06, [{ days: [0, 2, 4], enabled: true }, { days: [1], enabled: false }])).toBeCloseTo(0.18);
    expect(weekEstimate(0.06, [{ days: [1, 1], enabled: true }])).toBeCloseTo(0.06);
    expect(weekEstimate(0, [{ days: [1], enabled: true }])).toBeNull();
    expect(weekEstimate(0.06, [])).toBeNull();
  });
  it("says what a run used, by part", () => {
    expect(runParts({ recipe: 3, path: 2, report: 1, draft: 0 })).toBe("단계 3번 + 길 고르기 2번 + 보고 1번");
  });
});

describe("rows and the alert", () => {
  it("shares against the biggest row", () => {
    const rows = [{ totals: T(0.4) }, { totals: T(0.1) }];
    expect(shareOf(0.1, rows)).toBeCloseTo(0.25);
    expect(shareOf(0.1, [])).toBe(0);
  });
  it("reads the alert amount", () => {
    expect(readAlert("")).toEqual({ ok: true, value: null });
    expect(readAlert(" $2 ")).toEqual({ ok: true, value: 2 });
    expect(readAlert("1.239")).toEqual({ ok: true, value: 1.24 });
    expect(readAlert("0")).toEqual({ ok: false });
    expect(readAlert("abc")).toEqual({ ok: false });
    expect(readAlert("5000")).toEqual({ ok: false });
  });
});
