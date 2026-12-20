import { describe, expect, it } from "vitest";
import type { WorkflowDraft, WorkflowNode } from "../types";
import { MAX_NODES } from "./graph";
import { addAgain, againOf, cannotAddAgain, chainOf, fromChain, insertStep, moveStep, orderOf, removeStep } from "./steps";

const node = (id: string, employee_id: number | null = 1, x = 0, y = 0): WorkflowNode => ({
  id,
  employee_id,
  prompt: `${id} 할 일`,
  confirm: false,
  x,
  y,
});
const e = (source: string, target: string) => ({ source, target });
const back = (source: string, target: string, when = "고칠 점이 있으면") => ({ source, target, when, otherwise: false, again: true });
/** n1 → n2 → n3, ↩ n3 → n1 if 고칠 점이 있으면, else on (그 밖에) when there is a step after it. */
function looped(...ids: string[]): WorkflowDraft {
  const d = line(...ids);
  return {
    ...d,
    edges: [...d.edges.map((x) => (x.source === "n3" ? { ...x, when: "", otherwise: true } : x)), back("n3", "n1")],
  };
}

function line(...ids: string[]): WorkflowDraft {
  return { title: "레시피", nodes: ids.map((id, i) => node(id, i + 1)), edges: ids.slice(1).map((id, i) => e(ids[i], id)) };
}

describe("chainOf", () => {
  it("reads one straight line in arrow order, whatever order the nodes are in", () => {
    expect(chainOf([node("b"), node("a"), node("c")], [e("b", "c"), e("a", "b")])).toEqual(["a", "b", "c"]);
  });

  it("counts a single step and an empty recipe", () => {
    expect(chainOf([node("a")], [])).toEqual(["a"]);
    expect(chainOf([], [])).toEqual([]);
  });

  it("is null for branches, joins, steps apart, loops and stray arrows", () => {
    const abc = [node("a"), node("b"), node("c")];
    expect(chainOf(abc, [e("a", "b"), e("a", "c")])).toBeNull(); // branch
    expect(chainOf(abc, [e("a", "c"), e("b", "c")])).toBeNull(); // join
    expect(chainOf(abc, [e("a", "b")])).toBeNull(); // c apart
    expect(chainOf([node("a"), node("b")], [e("a", "b"), e("b", "a")])).toBeNull(); // loop
    expect(chainOf(abc, [e("a", "b"), e("b", "x")])).toBeNull(); // unknown node
    expect(chainOf([node("a")], [e("a", "a")])).toBeNull();
    expect(chainOf([], [e("a", "b")])).toBeNull();
  });
});

describe("orderOf", () => {
  it("puts every arrow forward and same-depth steps top to bottom", () => {
    const nodes = [node("d", 1, 520, 40), node("c", 1, 260, 170), node("b", 1, 260, 40), node("a", 1, 40, 40)];
    expect(orderOf(nodes, [e("a", "b"), e("a", "c"), e("b", "d"), e("c", "d")])).toEqual(["a", "b", "c", "d"]);
  });

  it("puts a step after its latest parent", () => {
    const nodes = [node("a", 1, 40, 40), node("b", 1, 300, 40), node("c", 1, 100, 200)];
    // a → b → c and a → c: c is two steps along even though it sits left
    expect(orderOf(nodes, [e("a", "b"), e("b", "c"), e("a", "c")])).toEqual(["a", "b", "c"]);
  });

  it("falls back to picture order on a loop", () => {
    const nodes = [node("b", 1, 300, 40), node("a", 1, 40, 40)];
    expect(orderOf(nodes, [e("a", "b"), e("b", "a")])).toEqual(["a", "b"]);
  });
});

describe("fromChain", () => {
  it("draws one row of arrows laid out like the backend's draft", () => {
    const out = fromChain([node("a", 1, 900, 900), node("b", 2, 5, 5)], ["b", "a", "gone"]);
    expect(out.edges).toEqual([e("b", "a")]);
    expect(out.nodes.map(({ id, x, y }) => ({ id, x, y }))).toEqual([
      { id: "b", x: 40, y: 40 },
      { id: "a", x: 300, y: 40 },
    ]);
    expect(out.nodes[0].employee_id).toBe(2);
  });
});

describe("moveStep", () => {
  it("swaps with the neighbour and stays at the ends", () => {
    const d = line("n1", "n2", "n3");
    expect(chainOf(moveStep(d, "n2", -1).nodes, moveStep(d, "n2", -1).edges)).toEqual(["n2", "n1", "n3"]);
    const down = moveStep(d, "n1", 1);
    expect(chainOf(down.nodes, down.edges)).toEqual(["n2", "n1", "n3"]);
    expect(moveStep(d, "n1", -1)).toBe(d);
    expect(moveStep(d, "n3", 1)).toBe(d);
  });

  it("keeps the rest of the recipe", () => {
    const d = { ...line("n1", "n2"), about: "설명", publish_stage: "confirm" as const };
    const out = moveStep(d, "n2", -1);
    expect(out.about).toBe("설명");
    expect(out.publish_stage).toBe("confirm");
  });

  it("does nothing with branches", () => {
    const d: WorkflowDraft = { title: "", nodes: [node("a"), node("b"), node("c")], edges: [e("a", "b"), e("a", "c")] };
    expect(moveStep(d, "b", -1)).toBe(d);
  });
});

describe("insertStep", () => {
  it("adds an empty step with a new id for the step before it's employee", () => {
    const d = line("n1", "n3");
    const out = insertStep(d, 1, 9);
    const order = chainOf(out.nodes, out.edges)!;
    expect(order).toHaveLength(3);
    const added = out.nodes.find((n) => !["n1", "n3"].includes(n.id))!;
    expect(added.id).toBe("n4");
    expect(order[1]).toBe(added.id);
    expect(added).toMatchObject({ employee_id: 1, prompt: "", confirm: false });
  });

  it("uses the first step's employee when put first, the fallback when empty", () => {
    const first = insertStep(line("n1", "n2"), 0, 9);
    expect(first.nodes.find((n) => n.id === "n3")!.employee_id).toBe(1);
    expect(chainOf(first.nodes, first.edges)![0]).toBe("n3");
    const empty = insertStep({ title: "", nodes: [], edges: [] }, 0, 9);
    expect(empty.nodes).toEqual([{ id: "n1", employee_id: 9, prompt: "", confirm: false, x: 40, y: 40 }]);
    expect(empty.edges).toEqual([]);
  });

  it("stops at the limit, out of range, and with branches", () => {
    const full = line(...Array.from({ length: MAX_NODES }, (_, i) => `n${i + 1}`));
    expect(insertStep(full, 0, 1)).toBe(full);
    const d = line("n1");
    expect(insertStep(d, 5, 1)).toBe(d);
    const branch: WorkflowDraft = { title: "", nodes: [node("a"), node("b"), node("c")], edges: [e("a", "b"), e("a", "c")] };
    expect(insertStep(branch, 1, 1)).toBe(branch);
  });
});

describe("removeStep", () => {
  it("a removed 결과물 step never passes its mark to a new step that gets its id", () => {
    const d = { ...line("n1", "n2", "n3"), deliverable: "n3" };
    const gone = removeStep(d, "n3");
    expect(gone.deliverable).toBeNull();
    const again = insertStep(gone, 2, 1);
    expect(again.nodes.map((n) => n.id)).toContain("n3");
    expect(again.deliverable).toBeNull();
    expect(removeStep({ ...d, deliverable: "n1" }, "n2").deliverable).toBe("n1");
  });

  it("joins the steps around it", () => {
    const out = removeStep(line("n1", "n2", "n3"), "n2");
    expect(out.edges).toEqual([e("n1", "n3")]);
    expect(out.nodes.map((n) => n.id)).toEqual(["n1", "n3"]);
  });

  it("never removes the last step, an unknown one, or one with branches", () => {
    const one = line("n1");
    expect(removeStep(one, "n1")).toBe(one);
    const two = line("n1", "n2");
    expect(removeStep(two, "x")).toBe(two);
    const branch: WorkflowDraft = { title: "", nodes: [node("a"), node("b"), node("c")], edges: [e("a", "b"), e("a", "c")] };
    expect(removeStep(branch, "b")).toBe(branch);
  });
});

describe("↩ 다시 in a one-line recipe", () => {
  it("still reads as a line, and orders by the forward arrows", () => {
    const d = looped("n1", "n2", "n3", "n4");
    expect(chainOf(d.nodes, d.edges)).toEqual(["n1", "n2", "n3", "n4"]);
    expect(orderOf(d.nodes, d.edges)).toEqual(["n1", "n2", "n3", "n4"]);
    // a forward arrow with a condition is a 갈림길 between steps: the picture
    const cond = { ...d, edges: d.edges.map((x) => (x.source === "n1" ? { ...x, when: "짧으면" } : x)) };
    expect(chainOf(cond.nodes, cond.edges)).toBeNull();
  });

  it("keeps ↩ while it points up and the arrow on as 그 밖에", () => {
    const d = looped("n1", "n2", "n3", "n4");
    const down = moveStep(d, "n1", 1); // n2 n1 n3 n4: n3 → n1 still points up
    expect(down.edges).toContainEqual(back("n3", "n1"));
    expect(down.edges).toContainEqual({ source: "n3", target: "n4", when: "", otherwise: true });
    expect(down.edges.filter((x) => x.otherwise)).toHaveLength(1);
    const up = moveStep(d, "n3", -1); // n1 n3 n2 n4: still up
    expect(up.edges).toContainEqual(back("n3", "n1"));
    expect(up.edges).toContainEqual({ source: "n3", target: "n2", when: "", otherwise: true });
  });

  it("drops a ↩ that would point down, and 그 밖에 with it", () => {
    const d = looped("n1", "n2", "n3", "n4");
    const once = moveStep(d, "n3", -1);
    const twice = moveStep(once, "n3", -1); // n3 n1 n2 n4: n3 → n1 points down now
    expect(twice.edges.some((x) => x.again)).toBe(false);
    expect(twice.edges.some((x) => x.otherwise)).toBe(false);
    expect(chainOf(twice.nodes, twice.edges)).toEqual(["n3", "n1", "n2", "n4"]);
  });

  it("removing a step takes its ↩ arrows (from it or back to it) along", () => {
    const d = looped("n1", "n2", "n3", "n4");
    const noTarget = removeStep(d, "n1");
    expect(noTarget.edges).toEqual([e("n2", "n3"), e("n3", "n4")]);
    const noSource = removeStep(d, "n3");
    expect(noSource.edges.some((x) => x.again)).toBe(false);
    const other = removeStep(d, "n2");
    expect(other.edges).toContainEqual(back("n3", "n1"));
  });

  it("inserting a step keeps ↩", () => {
    const out = insertStep(looped("n1", "n2", "n3"), 1, 1);
    expect(out.edges).toContainEqual(back("n3", "n1"));
    expect(chainOf(out.nodes, out.edges)).toHaveLength(4);
  });

  it("＋ ↩ 다시 하기 goes back to the first step free, waiting for its condition", () => {
    const d = line("n1", "n2", "n3");
    expect(cannotAddAgain(d, "n1")).toContain("첫 단계");
    expect(cannotAddAgain(d, "n2")).toBeNull();
    const added = addAgain(d, "n2");
    expect(againOf(added, "n2")).toEqual([back("n2", "n1", "")]);
    expect(cannotAddAgain(added, "n2")).toContain("이미");
    expect(addAgain(added, "n2")).toBe(added);
    // the last step can have one too (it has no arrow on)
    const last = addAgain(d, "n3");
    expect(againOf(last, "n3")).toEqual([back("n3", "n1", "")]);
    const branch: WorkflowDraft = { title: "", nodes: [node("a"), node("b"), node("c")], edges: [e("a", "b"), e("a", "c")] };
    expect(cannotAddAgain(branch, "b")).toContain("🧩");
  });
});
