import { describe, expect, it } from "vitest";
import {
  type Actor,
  type Script,
  type Step,
  CHAT_GAP_MS,
  allowedWhenReduced,
  askBubble,
  askingStage,
  baseScript,
  chatKey,
  leaveScript,
  pickChat,
  reportScene,
  shouldReplace,
  strollScript,
  waveScript,
  walkMs,
} from "./choreography";
import { DOOR, LOUNGE, REPORT_SPOT, SEAT, inLounge } from "./layout";

/** Deterministic rng cycling through the given values. */
const seq = (...v: number[]) => {
  let i = 0;
  return () => v[i++ % v.length];
};
const script = (kind: Script["kind"]): Script => ({ kind, steps: [] });
const walks = (s: Script) => s.steps.filter((x): x is Extract<Step, { do: "walk" }> => x.do === "walk");
/** How long a script takes before its first `say` (walks + waits). */
function msUntilFirstSay(s: Script, from: { x: number; y: number }) {
  let t = 0;
  let at = from;
  for (const st of s.steps) {
    if (st.do === "say") return t;
    if (st.do === "wait") t += st.ms;
    if (st.do === "walk") {
      t += walkMs(at, st.to);
      at = st.to;
    }
  }
  return Infinity;
}

describe("shouldReplace", () => {
  it("lets real state beat decoration, never the other way round", () => {
    expect(shouldReplace(script("chat"), script("work"))).toBe(true);
    expect(shouldReplace(script("report"), script("work"))).toBe(true); // next task starts mid-walk
    expect(shouldReplace(script("work"), script("ask"))).toBe(true);
    expect(shouldReplace(script("work"), script("report"))).toBe(false);
    expect(shouldReplace(script("ask"), script("chat"))).toBe(false);
    expect(shouldReplace(script("stroll"), script("chat"))).toBe(true);
    expect(shouldReplace(undefined, script("stroll"))).toBe(true);
  });
  it("never interrupts someone walking out", () => {
    expect(shouldReplace(script("leave"), script("ask"))).toBe(false);
    expect(shouldReplace(script("leave"), script("leave"))).toBe(false);
  });
});

describe("standing state", () => {
  it("sits a worker at their own desk", () => {
    const s = baseScript({ status: "working", desk: 3 });
    expect(s.kind).toBe("work");
    expect(walks(s)[0].to).toEqual(SEAT(3));
    expect(s.steps).toContainEqual({ do: "pose", pose: "typing" });
  });
  it("puts a question before work, and turns to the door after a minute", () => {
    const fresh = baseScript({ status: "working", desk: 1, asking: "fresh" });
    expect(fresh.kind).toBe("ask");
    expect(fresh.steps).toContainEqual({ do: "pose", pose: "raising" });
    expect(fresh.steps.some((x) => x.do === "face")).toBe(false);
    expect(baseScript({ status: "working", desk: 1, asking: "turned" }).steps).toContainEqual({ do: "face", toward: DOOR });
  });
  it("lets everyone else stroll in the lounge", () => {
    for (const status of ["idle", "error"]) {
      const s = baseScript({ status, desk: 0 }, seq(0.5));
      expect(s.kind).toBe("stroll");
      expect(inLounge(walks(s)[0].to)).toBe(true);
    }
  });
  it("pauses a moment before the very first stroll in from the door", () => {
    expect(strollScript(seq(0), true).steps[0]).toEqual({ do: "wait", ms: 300 });
    expect(strollScript(seq(0)).steps[0].do).toBe("walk");
  });
});

describe("askingStage", () => {
  const t0 = Date.parse("2026-12-19T03:00:00Z");
  it("turns at one minute and speaks up at three", () => {
    expect(askingStage(t0, t0 + 59_999)).toBe("fresh");
    expect(askingStage(t0, t0 + 60_000)).toBe("turned");
    expect(askingStage(t0, t0 + 179_999)).toBe("turned");
    expect(askingStage(t0, t0 + 180_000)).toBe("long");
  });
  it("says it is still waiting only when long", () => {
    expect(askBubble("fresh").text).toBe("🙋 확인해 주세요!");
    expect(askBubble("turned").text).toBe("🙋 확인해 주세요!");
    expect(askBubble("long").text).toBe("⏳ 아직 기다리고 있어요");
  });
});

describe("reportScene", () => {
  it("walks to the report box and drops the report", () => {
    const s = reportScene("done", false) as Script;
    expect(s.kind).toBe("report");
    expect(walks(s)[0].to).toEqual(REPORT_SPOT);
    expect(s.steps).toContainEqual({ do: "drop" });
    expect(s.steps).toContainEqual(expect.objectContaining({ do: "say", bubble: { text: "✅ 끝났어요!", tone: "done" } }));
  });
  it("says so sadly when it failed", () => {
    const s = reportScene("failed", false) as Script;
    expect(s.steps).toContainEqual(expect.objectContaining({ bubble: { text: "😥 잘 안 됐어요…", tone: "error" } }));
  });
  it("only shows a ✅ at the desk when the next task already started", () => {
    expect(reportScene("done", true)).toEqual({ text: "✅ 끝났어요!", tone: "done" });
  });
});

describe("arrivals and departures", () => {
  it("says goodbye, walks to the door and leaves", () => {
    const s = leaveScript();
    expect(s.kind).toBe("leave");
    expect(walks(s).at(-1)!.to).toEqual(DOOR);
    expect(s.steps.at(-1)).toEqual({ do: "exit" });
  });
  it("waves at the newcomer and puts the hand down again", () => {
    const s = waveScript(DOOR, seq(0));
    expect(s.steps).toContainEqual({ do: "face", toward: DOOR });
    expect(s.steps.at(-1)).toEqual({ do: "pose", pose: "stand" });
  });
});

describe("pickChat", () => {
  const at = (x: number, y: number) => ({ x, y });
  const actor = (id: number, pos = at(700, 300), kind: Actor["kind"] = "stroll"): Actor => ({ id, pos, kind, roleEmoji: "💻" });
  const now = 1_000_000;

  it("needs two strolling employees inside the lounge", () => {
    expect(pickChat([actor(1)], now, seq(0), new Map())).toBeNull();
    expect(pickChat([actor(1), actor(2, at(100, 300))], now, seq(0), new Map())).toBeNull(); // 2 is not in the lounge
    expect(pickChat([actor(1), actor(2, undefined, "work")], now, seq(0), new Map())).toBeNull();
    expect(pickChat([actor(1), actor(2, undefined, "wave")], now, seq(0), new Map())).toBeNull();
    expect(pickChat([actor(1), actor(2)], now, seq(0), new Map())).not.toBeNull();
  });

  it("keeps to one pair at a time", () => {
    expect(pickChat([actor(1, undefined, "chat"), actor(2), actor(3)], now, seq(0), new Map())).toBeNull();
  });

  it("lets the same pair talk again only after a minute", () => {
    const recent = new Map([[chatKey({ a: 2, b: 1 }), now - CHAT_GAP_MS + 1]]);
    expect(pickChat([actor(1), actor(2)], now, seq(0), recent)).toBeNull();
    expect(pickChat([actor(1), actor(2)], now + 1, seq(0), recent)).not.toBeNull();
    // another pair is still free
    const c = pickChat([actor(1), actor(2), actor(3)], now, seq(0), recent)!;
    expect(chatKey(c)).not.toBe("1-2");
  });

  it("meets side by side inside the lounge, faces each other and starts talking together", () => {
    const a = actor(1, at(LOUNGE.x0, LOUNGE.y0));
    const b = actor(2, at(LOUNGE.x1, LOUNGE.y1));
    const c = pickChat([a, b], now, seq(0.3, 0.7, 0.1), new Map())!;
    const sa = c.scripts[1];
    const sb = c.scripts[2];
    expect(sa.with).toBe(2);
    expect(sb.with).toBe(1);
    const [ea, eb] = [walks(sa)[0].to, walks(sb)[0].to];
    expect(inLounge(ea) && inLounge(eb)).toBe(true);
    expect(ea.y).toBe(eb.y);
    expect(Math.abs(ea.x - eb.x)).toBe(60);
    expect(sa.steps).toContainEqual({ do: "face", toward: eb });
    // a speaks first; b answers one turn later, once both have arrived
    const first = msUntilFirstSay(sa, a.pos);
    expect(first).toBeCloseTo(Math.max(walkMs(a.pos, ea), walkMs(b.pos, eb)));
    expect(msUntilFirstSay(sb, b.pos)).toBeCloseTo(first + 1600);
  });

  it("talks in emoji only", () => {
    const c = pickChat([actor(1), actor(2)], now, Math.random, new Map())!;
    for (const s of Object.values(c.scripts))
      for (const st of s.steps)
        if (st.do === "say") expect(st.bubble.text).toMatch(/^\p{Extended_Pictographic}\uFE0F?$/u);
  });
});

it("drops small talk when motion is reduced, keeps everything real", () => {
  expect(allowedWhenReduced(script("chat"))).toBe(false);
  for (const k of ["leave", "ask", "work", "report", "wave", "stroll"] as const) expect(allowedWhenReduced(script(k))).toBe(true);
});
