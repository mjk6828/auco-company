import { describe, expect, it } from "vitest";
import type { Division, OfficeSummary } from "@/features/office";
import { groupOffices } from "./switcher";

const office = (id: number, division_id: number | null): OfficeSummary => ({
  id,
  name: `팀${id}`,
  workdir: `/w/${id}`,
  theme: "mint",
  created_at: "",
  division_id,
  headcount: 0,
  working: 0,
  employees: [],
});
const division = (id: number): Division => ({
  id,
  name: `본부${id}`,
  emoji: "🏢",
  head_office_id: null,
  office_ids: [],
  created_at: "",
});

describe("groupOffices", () => {
  it("groups by division, skips empty divisions, puts loose teams last", () => {
    const groups = groupOffices([office(1, null), office(2, 7), office(3, 7)], [division(9), division(7)]);
    expect(groups.map((g) => [g.division?.id ?? null, g.offices.map((o) => o.id)])).toEqual([
      [7, [2, 3]],
      [null, [1]],
    ]);
  });

  it("treats an unknown division as none", () => {
    expect(groupOffices([office(1, 5)], [])).toEqual([{ division: null, offices: [office(1, 5)] }]);
  });
});
