import { describe, expect, it } from "vitest";
import type { Workflow, WorkflowDraft } from "../types";
import {
  MAX_NODES,
  addNode,
  blanksIn,
  blanksOf,
  cannotConnect,
  cannotGoBack,
  connect,
  connectBack,
  disconnect,
  draftOf,
  looseNodes,
  mergeSnapshot,
  moveNode,
  nextNodeId,
  problems,
  removeNode,
} from "./graph";

function picture(): WorkflowDraft {
  let d: WorkflowDraft = { title: "보고서", nodes: [], edges: [] };
  for (const who of [1, 2, 3, 4]) d = addNode(d, who, 0, 0);
  d = connect(connect(connect(connect(d, "n1", "n2"), "n1", "n3"), "n2", "n4"), "n3", "n4");
  return { ...d, nodes: d.nodes.map((n) => ({ ...n, prompt: `${n.id} 일` })) };
}

describe("graph", () => {
  it("adds nodes with fresh ids up to the limit", () => {
    expect(nextNodeId([])).toBe("n1");
    let d: WorkflowDraft = { title: "", nodes: [], edges: [] };
    for (let i = 0; i < MAX_NODES + 2; i++) d = addNode(d, 1, -5, 99999);
    expect(d.nodes).toHaveLength(MAX_NODES);
    expect(d.nodes[0]).toMatchObject({ id: "n1", x: 0, y: 4000 });
    d = removeNode(d, "n2");
    expect(nextNodeId(d.nodes)).toBe("n9");
  });

  it("refuses arrows that loop, repeat or point at themselves", () => {
    const d = picture();
    expect(cannotConnect(d, "n4", "n1")).toContain("↩ 다시로만");
    expect(cannotConnect(d, "n1", "n1")).toContain("자기 자신");
    expect(cannotConnect(d, "n1", "n2")).toContain("이미");
    expect(cannotConnect(d, "n2", "n3")).toBeNull();
    expect(connect(d, "n4", "n1")).toBe(d);
    expect(disconnect(d, "n1", "n2").edges).toHaveLength(3);
  });

  it("↩ draws an arrow back to an earlier step only, waiting for its condition", () => {
    const d = picture();
    expect(cannotGoBack(d, "n4", "n1")).toBeNull();
    expect(cannotGoBack(d, "n2", "n3")).toContain("앞 단계로만");
    expect(cannotGoBack(d, "n1", "n4")).toContain("앞 단계로만");
    const back = connectBack(d, "n4", "n1");
    expect(back.edges.at(-1)).toEqual({ source: "n4", target: "n1", when: "", otherwise: false, again: true });
    expect(problems(back, [1, 2, 3, 4]).save).toContain("↩ 다시 화살표에는 조건을 적어 주세요.");
    expect(cannotGoBack(back, "n4", "n1")).toContain("이미");
    // forward arrows still see no loop: n4 → n1 is not "before"
    expect(cannotConnect(back, "n2", "n3")).toBeNull();
    expect(looseNodes(back).size).toBe(0);
  });

  it("taking an arrow off a 갈림길 keeps its paths consistent", () => {
    const d: WorkflowDraft = {
      ...picture(),
      edges: [
        { source: "n1", target: "n2", when: "짧으면" },
        { source: "n1", target: "n3", otherwise: true },
        { source: "n2", target: "n4" },
        { source: "n3", target: "n4" },
      ],
    };
    // no condition left: 그 밖에 is a plain arrow again
    expect(disconnect(d, "n1", "n2").edges[0]).toEqual({ source: "n1", target: "n3", otherwise: false });
    expect(removeNode(d, "n2").edges[0]).toEqual({ source: "n1", target: "n3", otherwise: false });
  });

  it("removing a node takes its arrows along", () => {
    const d = removeNode(picture(), "n1");
    expect(d.edges).toEqual([
      { source: "n2", target: "n4" },
      { source: "n3", target: "n4" },
    ]);
  });

  it("finds nodes cut off from the rest", () => {
    expect(looseNodes(picture()).size).toBe(0);
    const d = addNode(picture(), 1, 0, 0);
    expect([...looseNodes(d)]).toEqual(["n5"]);
    expect(looseNodes(addNode({ title: "", nodes: [], edges: [] }, 1, 0, 0)).size).toBe(0);
  });

  it("finds blanks like the backend", () => {
    expect(blanksIn("{주제}로 {대상 독자}에게 {주제} {} {a-b}")).toEqual(["주제", "대상 독자"]);
    expect(blanksOf(picture())).toEqual([]);
    expect(blanksIn("{e\u0301}")).toEqual([]); // a combining mark is not a word letter (Python \\w)
  });

  it("tells what stops saving and running", () => {
    const d = { ...addNode(picture(), null, 0, 0), title: " " };
    const p = problems(d, [1, 2, 3]);
    expect(p.save).toEqual(["레시피 이름을 적어 주세요."]);
    expect(p.nodes.n4).toEqual(["직원을 골라 주세요."]); // 4 left the office
    expect(p.nodes.n5).toEqual(["직원을 골라 주세요.", "할 일을 적어 주세요.", "화살표로 이어 주세요."]);
    expect(p.run).toHaveLength(3);
    expect(problems(picture(), [1, 2, 3, 4])).toEqual({ save: [], run: [], nodes: {} });
  });

  it("moves within the canvas", () => {
    expect(moveNode(picture(), "n1", 12.6, -3).nodes[0]).toMatchObject({ x: 13, y: 0 });
  });

  it("merges a snapshot with newer live updates only", () => {
    const a = { id: 1, version: 2 };
    expect(mergeSnapshot([a], [{ id: 1, version: 1 }])).toEqual([a]);
    expect(mergeSnapshot([a], [{ id: 1, version: 3 }, { id: 2, version: 1 }])).toEqual([
      { id: 1, version: 3 },
      { id: 2, version: 1 },
    ]);
    expect(mergeSnapshot([a], [{ id: 2, version: 1 }], true).map((x) => x.id)).toEqual([2, 1]);
  });
});

describe("removeNode and the 결과물", () => {
  it("drops the 결과물 mark of the node it removes", () => {
    const d = { ...picture(), deliverable: "n1" };
    expect(removeNode(d, "n1").deliverable).toBeNull();
    expect(removeNode({ ...d, deliverable: "n2" }, "n1").deliverable).toBe("n2");
  });
});

describe("draftOf and the 결과물 모양", () => {
  const saved = (extra: Partial<Workflow>): Workflow => ({
    id: 1,
    office_id: 1,
    title: "t",
    nodes: [],
    edges: [],
    blanks: [],
    version: 1,
    created_at: "",
    updated_at: "",
    about: "",
    fields: {},
    deliverable: null,
    result_node: null,
    publish_stage: "ready",
    publish_to: null,
    auto_off_reason: "",
    ...extra,
  });
  it("reads the saved 결과물 모양, missing (older backend) as plain", () => {
    expect(draftOf(saved({ result_format: "youtube" })).result_format).toBe("youtube");
    expect(draftOf(saved({})).result_format).toBe("plain");
  });
});
