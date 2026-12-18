import { describe, expect, it } from "vitest";
import type { Approval } from "@/features/work";
import { firstAskByEmployee } from "./asking";

const ask = (id: number, employee_id: number) => ({ id, employee_id }) as Approval;

describe("firstAskByEmployee", () => {
  it("keeps each employee's oldest request, in roster order", () => {
    const map = firstAskByEmployee([ask(5, 2), ask(3, 2), ask(4, 1)], [{ id: 1 }, { id: 2 }]);
    expect([...map.keys()]).toEqual([1, 2]);
    expect(map.get(2)?.id).toBe(3);
  });
  it("ignores requests of people not in the roster", () => {
    expect(firstAskByEmployee([ask(1, 9)], [{ id: 1 }]).size).toBe(0);
  });
});
