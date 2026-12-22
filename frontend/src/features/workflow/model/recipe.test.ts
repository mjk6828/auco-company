import { describe, expect, it } from "vitest";
import type { Task } from "@/features/work";
import type { WorkflowDraft, WorkflowRun } from "../types";
import { deliverableText, fieldLabel, lastRunOf, latestTask, nextRating, nodeOrder, ratingEmoji, recipeBody, runDeliverable, stepRows, shortValue, valueLength, valueLimit, withLong } from "./recipe";

const node = (id: string, who: number | null, prompt = id) => ({ id, employee_id: who, prompt, confirm: false, x: 0, y: 0 });

// pictured out of order: c is drawn first but comes last
function run(extra: Partial<WorkflowRun> = {}): WorkflowRun {
  return {
    id: 1,
    office_id: 1,
    workflow_id: 7,
    title: "t",
    nodes: [node("c", 3), node("a", 1), node("b", 2)],
    edges: [
      { source: "a", target: "b" },
      { source: "b", target: "c" },
    ],
    inputs: {},
    states: { a: "done", b: "running", c: "pending" },
    status: "running",
    schedule_id: null,
    failure: null,
    version: 1,
    created_at: "",
    updated_at: "",
    ...extra,
  };
}

function task(id: number, nodeId: string | null, result: string | null): Task {
  return {
    id,
    office_id: 1,
    employee_id: 1,
    prompt: "",
    kind: "workflow",
    status: "done",
    result,
    cost_usd: null,
    created_at: "",
    started_at: null,
    finished_at: null,
    run_id: 1,
    node_id: nodeId,
    issue_id: null,
  };
}

describe("nodeOrder", () => {
  it("follows the arrows", () => {
    const r = run();
    expect(nodeOrder(r.nodes, r.edges)).toEqual(["a", "b", "c"]);
  });
  it("keeps branches in picture order", () => {
    const nodes = [node("a", 1), node("b", 2), node("c", 3), node("d", 4)];
    const edges = [
      { source: "a", target: "b" },
      { source: "a", target: "c" },
      { source: "b", target: "d" },
      { source: "c", target: "d" },
    ];
    expect(nodeOrder(nodes, edges)).toEqual(["a", "b", "c", "d"]);
  });
  it("falls back to the picture order on a loop", () => {
    const nodes = [node("a", 1), node("b", 2)];
    expect(
      nodeOrder(nodes, [
        { source: "a", target: "b" },
        { source: "b", target: "a" },
      ]),
    ).toEqual(["a", "b"]);
  });
});

describe("runDeliverable", () => {
  it("is the node fixed at the start", () => {
    expect(runDeliverable(run({ deliverable: "b" }))).toBe("b");
  });
  it("is the last node for old runs", () => {
    expect(runDeliverable(run())).toBe("c");
    expect(runDeliverable(run({ deliverable: null }))).toBe("c");
  });
  it("is the last node when the fixed one isn't in the run", () => {
    expect(runDeliverable(run({ deliverable: "zz" }))).toBe("c");
  });
  it("is null for a run without nodes", () => {
    expect(runDeliverable(run({ nodes: [], edges: [] }))).toBeNull();
  });
});

describe("deliverableText", () => {
  it("is the latest try's result of the 결과물 node", () => {
    const tasks = [task(1, "c", "first"), task(2, "a", "other"), task(3, "c", "second"), task(4, null, "lead report")];
    expect(latestTask(tasks, "c")?.id).toBe(3);
    expect(deliverableText(run(), tasks)).toBe("second");
  });
  it("is null with no result yet", () => {
    expect(deliverableText(run(), [task(1, "c", null)])).toBeNull();
    expect(deliverableText(run(), [task(1, "c", "  ")])).toBeNull();
    expect(deliverableText(run(), [])).toBeNull();
  });
});

describe("stepRows", () => {
  it("lists steps in arrow order with their state", () => {
    expect(stepRows(run({ deliverable: "b" }))).toEqual([
      { n: 1, nodeId: "a", employeeId: 1, state: "done", deliverable: false },
      { n: 2, nodeId: "b", employeeId: 2, state: "running", deliverable: true },
      { n: 3, nodeId: "c", employeeId: 3, state: "pending", deliverable: false },
    ]);
  });
  it("shows a waiting 🙋 approval on a running step", () => {
    const rows = stepRows(run(), new Set(["b", "c"]));
    expect(rows.map((r) => r.state)).toEqual(["done", "asking", "pending"]);
  });
});

describe("recipeBody", () => {
  const draft: WorkflowDraft = {
    title: "  영상 기획 ",
    nodes: [node("n1", 1, "{주제}로 {길이}"), node("n2", 2)],
    edges: [{ source: "n1", target: "n2" }],
    about: " 한 줄 ",
    fields: { 주제: { hint: " 어떤 영상? ", example: "캠핑" }, 없어진칸: { hint: "x", example: "" } },
    deliverable: "n9",
  };
  it("keeps guides only for blanks it has and a 결과물 node that is there", () => {
    const body = recipeBody(draft);
    expect(body.title).toBe("영상 기획");
    expect(body.about).toBe("한 줄");
    expect(body.fields).toEqual({ 주제: { hint: "어떤 영상?", example: "캠핑", long: false } });
    expect(body.deliverable).toBeNull();
    expect(recipeBody({ ...draft, deliverable: "n1" }).deliverable).toBe("n1");
  });
  it("leaves out what the draft doesn't have (the saved look stays)", () => {
    const body = recipeBody({ title: "t", nodes: [], edges: [] });
    expect("about" in body || "fields" in body || "deliverable" in body).toBe(false);
    expect("publish_stage" in body || "publish_to" in body).toBe(false);
    expect("result_format" in body).toBe(false);
  });
  it("🔀 sends every arrow key, conditions on one line", () => {
    const edges = [
      { source: "n1", target: "n2", otherwise: true },
      { source: "n2", target: "n1", when: " 고칠 점이\n있으면 ", again: true },
    ];
    expect(recipeBody({ ...draft, edges }).edges).toEqual([
      { source: "n1", target: "n2", when: "", otherwise: true, again: false },
      { source: "n2", target: "n1", when: "고칠 점이 있으면", otherwise: false, again: true },
    ]);
  });
  it("↩ arrows don't change the step order", () => {
    const nodes = [node("n1", 1), node("n2", 2), node("n3", 3)];
    const edges = [
      { source: "n1", target: "n2" },
      { source: "n2", target: "n3" },
      { source: "n3", target: "n1", when: "다시", again: true },
    ];
    expect(nodeOrder(nodes, edges)).toEqual(["n1", "n2", "n3"]);
  });
  it("sends the 결과물 모양, an unknown one as plain", () => {
    expect(recipeBody({ ...draft, result_format: "blog" }).result_format).toBe("blog");
    expect(recipeBody({ ...draft, result_format: "html" as never }).result_format).toBe("plain");
  });
  it("sends the 📤 target while its blank is there, and drops it (back to ready) when it is gone", () => {
    const target = { kind: "github_pr" as const, branch_blank: "주제" };
    const kept = recipeBody({ ...draft, publish_stage: "confirm", publish_to: target });
    expect(kept.publish_stage).toBe("confirm");
    expect(kept.publish_to).toEqual(target);
    const gone = recipeBody({ ...draft, publish_stage: "confirm", publish_to: { ...target, branch_blank: "브랜치" } });
    expect(gone.publish_stage).toBe("ready");
    expect(gone.publish_to).toBeNull();
  });
});

describe("ratings and labels", () => {
  it("toggles a rating", () => {
    expect(nextRating(null, "used")).toBe("used");
    expect(nextRating("used", "edited")).toBe("edited");
    expect(nextRating("used", "used")).toBeNull();
    expect(ratingEmoji("edited")).toBe("✏️");
    expect(ratingEmoji(null)).toBe("");
  });
  it("labels a blank by its hint, else its name", () => {
    expect(fieldLabel({ 주제: { hint: "어떤 영상인가요?", example: "" } }, "주제")).toBe("어떤 영상인가요?");
    expect(fieldLabel({ 주제: { hint: " ", example: "" } }, "주제")).toBe("주제");
    expect(fieldLabel(undefined, "길이")).toBe("길이");
  });
  it("finds a recipe's latest run", () => {
    const runs = [run({ id: 3, workflow_id: 7 }), run({ id: 2, workflow_id: 8 }), run({ id: 1, workflow_id: 7 })];
    expect(lastRunOf(runs, { id: 7 })?.id).toBe(3);
    expect(lastRunOf(runs, { id: 9 })).toBeNull();
  });
});

describe("📄 긴 칸", () => {
  const fields = { 브리핑: { hint: "붙여넣기", example: "", long: true }, 날짜: { hint: "", example: "" } };
  it("takes a longer text than other blanks", () => {
    expect([valueLimit(fields, "브리핑"), valueLimit(fields, "날짜"), valueLimit(undefined, "x")]).toEqual([8000, 1000, 1000]);
  });
  it("is one per recipe: turning one on turns the other off", () => {
    const next = withLong(fields, "날짜", true);
    expect([next.브리핑.long, next.날짜.long]).toEqual([false, true]);
    expect(withLong(fields, "브리핑", false).브리핑).toEqual({ hint: "붙여넣기", example: "", long: false });
  });
  it("is saved with the guide, and shown short in a run", () => {
    const body = recipeBody({ title: "t", nodes: [node("n1", 1, "{브리핑}")], edges: [], fields });
    expect(body.fields?.브리핑.long).toBe(true);
    expect(valueLength(" 가😀 ")).toBe(2);
    expect(shortValue(`가\n${"나".repeat(200)}`)).toBe(`가 ${"나".repeat(78)}…`);
  });
});
