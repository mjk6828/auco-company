import { describe, expect, it } from "vitest";
import type { Division, OfficeSummary } from "../types";
import { groupOffices, headLabel } from "./divisions";

function office(id: number, division_id: number | null, lead?: string): OfficeSummary {
  return {
    id,
    name: `팀${id}`,
    workdir: "/w",
    theme: "mint",
    created_at: "",
    division_id,
    headcount: lead ? 1 : 0,
    working: 0,
    employees: lead ? ([{ id: id * 10, name: lead, is_lead: true }] as unknown as OfficeSummary["employees"]) : [],
  };
}

const div = (id: number, head: number | null = null): Division => ({
  id,
  name: `본부${id}`,
  emoji: "🏢",
  head_office_id: head,
  office_ids: [],
  created_at: "",
});

describe("🏢 lobby groups", () => {
  it("puts offices under their division, then the ungrouped", () => {
    const g = groupOffices([office(1, 2), office(2, null), office(3, 2), office(4, 99)], [div(2), div(5)]);
    expect(g.map((x) => [x.division?.id ?? null, x.offices.map((o) => o.id)])).toEqual([
      [2, [1, 3]],
      [5, []],
      [null, [2, 4]], // an unknown division counts as none
    ]);
  });

  it("shows one plain list when there are no divisions", () => {
    expect(groupOffices([office(1, null)], []).map((x) => x.division)).toEqual([null]);
    expect(groupOffices([office(1, 1)], [div(1)]).map((x) => x.division?.id)).toEqual([1]);
  });

  it("names the head team and its lead, or what is missing", () => {
    const offices = [office(1, 1, "쿠키"), office(2, 1)];
    expect(headLabel(div(1, 1), offices)).toEqual({ text: "팀1 (쿠키)", warn: false });
    expect(headLabel(div(1, 2), offices).warn).toBe(true);
    expect(headLabel(div(1, null), offices).text).toContain("안 정했어요");
  });
});
