// Scripts for the office floor: who walks where and says what, as plain data.
// Only things that really happened are acted out; small talk is emoji-only decoration (docs/specs/2026-12-19-office-life.md).
import type { EmployeeStatus } from "@/features/staff";
import type { Bubble } from "@/features/work";
import {
  BOARD,
  BOARD_SPOT,
  DOOR,
  LOUNGE,
  MEETING_SEATS,
  MEETING_TABLE,
  REPORT_BOX,
  REPORT_SPOT,
  SEAT,
  SPEED,
  inLounge,
  randomLoungeSpot,
} from "./layout";

export type Point = { x: number; y: number };
export type Pose = "stand" | "typing" | "raising";

/** walk blocks until arrival, wait blocks; say, face and pose take effect at once. exit removes the character. */
export type Step =
  | { do: "walk"; to: Point }
  | { do: "wait"; ms: number }
  | { do: "say"; bubble: Bubble; ms: number }
  | { do: "face"; toward: Point }
  | { do: "pose"; pose: Pose }
  | { do: "drop" }
  | { do: "exit" };

export type ScriptKind = "leave" | "ask" | "meet" | "work" | "report" | "handoff" | "pass" | "wave" | "chat" | "stroll";

export type Script = {
  kind: ScriptKind;
  steps: Step[];
  /** chat partner: when one of the two is called away, the other stops too */
  with?: number;
};

/** Higher wins: real state (leaving, a question, work) always beats decoration; a report is not cut off by a wave. */
export const PRIORITY: Record<ScriptKind, number> = {
  leave: 8,
  ask: 7,
  meet: 6, // in an issue's meeting: their turn is work too, but they take it in the meeting room
  work: 5,
  report: 4,
  handoff: 4, // the lead hands out a plan's work at the desks
  pass: 4, // 🧩 a workflow node is done: its result goes to the next node's desk (instead of the report box)
  wave: 3,
  chat: 2,
  stroll: 1,
};

/** The scripts that show a standing state (see baseKind); the others are one-off scenes. */
export const BASE_KINDS: readonly ScriptKind[] = ["ask", "meet", "work", "stroll"];

/**
 * Should `next` take over from what the character is doing now? `base` is the standing state right now:
 * a question or work script whose state has ended is stale and gives way to anything.
 * Same kind replaces (a later question stage, a second report): the director re-issues a base script only when
 * the standing state changes, so a stroll or work is not restarted on every message.
 */
export function shouldReplace(current: Script | undefined, next: Script, base?: ScriptKind): boolean {
  if (!current) return true;
  if (current.kind === "leave") return false; // walking out is always finished
  if (base && BASE_KINDS.includes(current.kind) && current.kind !== base) return true;
  return PRIORITY[next.kind] >= PRIORITY[current.kind];
}

export function walkMs(from: Point, to: Point): number {
  return (Math.hypot(to.x - from.x, to.y - from.y) / SPEED) * 1000;
}

/* ---------- the standing state: question, work, or a stroll ---------- */

export type AskStage = "fresh" | "turned" | "long";

/**
 * How long a question has waited: after a minute the employee turns to the door (the owner), after three they say so.
 * A snapshot: the director re-checks it now and then and re-issues the ask script when the stage moves on.
 */
export function askingStage(createdAt: number, now: number): AskStage {
  const s = (now - createdAt) / 1000;
  return s >= 180 ? "long" : s >= 60 ? "turned" : "fresh";
}

export function askBubble(stage: AskStage): Bubble {
  return stage === "long"
    ? { text: "⏳ 아직 기다리고 있어요", tone: "ask" }
    : { text: "🙋 확인해 주세요!", tone: "ask" };
}

/** `meeting`: their seat in the meeting room while an issue they attend is being discussed (0 = the lead). */
export type Standing = { status: EmployeeStatus; desk: number; asking?: AskStage; meeting?: number };

export function baseKind(s: Standing): "ask" | "meet" | "work" | "stroll" {
  return s.asking ? "ask" : s.meeting !== undefined ? "meet" : s.status === "working" ? "work" : "stroll";
}

/** The script for what the employee is doing anyway, when nothing else is going on. */
export function baseScript(s: Standing, rng: () => number = Math.random, firstStroll = false): Script {
  switch (baseKind(s)) {
    case "ask":
      // stand at the desk with a hand up (in front of it, so the hand shows); later, face the door
      return {
        kind: "ask",
        steps: [
          { do: "walk", to: SEAT(s.desk) },
          { do: "pose", pose: "raising" },
          ...(s.asking !== "fresh" ? [{ do: "face", toward: DOOR } as Step] : []),
        ],
      };
    case "meet":
      return meetScript(s.meeting ?? 0);
    case "work":
      return { kind: "work", steps: [{ do: "walk", to: SEAT(s.desk) }, { do: "pose", pose: "typing" }] };
    default:
      return strollScript(rng, firstStroll);
  }
}

/** One lounge stroll: (a short pause on arrival from the door) → a random spot → a rest. Repeated by the director. */
export function strollScript(rng: () => number = Math.random, first = false): Script {
  return {
    kind: "stroll",
    steps: [
      ...(first ? [{ do: "wait", ms: 300 + rng() * 1200 } as Step] : []),
      { do: "walk", to: randomLoungeSpot(rng) },
      { do: "wait", ms: 2500 + rng() * 5000 },
    ],
  };
}

/** To the meeting room. The lead (seat 0) first stops at the 📌 board to take the issue. Held until it ends. */
export function meetScript(seat: number): Script {
  const at = MEETING_SEATS[seat] ?? MEETING_SEATS[0];
  return {
    kind: "meet",
    steps: [
      { do: "pose", pose: "stand" },
      ...(seat === 0
        ? ([
            { do: "walk", to: BOARD_SPOT },
            { do: "face", toward: BOARD },
            { do: "say", bubble: { text: "📌 이슈 확인!", tone: "work" }, ms: 1500 },
            { do: "wait", ms: 900 },
          ] as Step[])
        : []),
      { do: "walk", to: at },
      { do: "face", toward: MEETING_TABLE },
    ],
  };
}

/* ---------- one-off scenes for things that happened ---------- */

/** A plan was approved: the lead stops by each assignee's desk ("이거 부탁해요!"), in plan order. */
export function handoffScript(desks: number[]): Script {
  const steps: Step[] = [{ do: "pose", pose: "stand" }];
  for (const d of desks) {
    const seat = SEAT(d);
    const beside = { x: seat.x + 44, y: seat.y + 10 };
    steps.push(
      { do: "walk", to: beside },
      { do: "face", toward: seat },
      { do: "say", bubble: { text: "📋 이거 부탁해요!", tone: "work" }, ms: 1600 },
      { do: "wait", ms: 1600 },
    );
  }
  return { kind: "handoff", steps };
}

/** 🧩 A workflow node is done and the next one starts: carry the 📄 to the next person's desk. */
export function passScript(desk: number): Script {
  const seat = SEAT(desk);
  return {
    kind: "pass",
    steps: [
      { do: "pose", pose: "stand" },
      { do: "walk", to: { x: seat.x + 44, y: seat.y + 10 } },
      { do: "face", toward: seat },
      { do: "say", bubble: PASS_BUBBLE, ms: 2000 },
      { do: "wait", ms: 2000 },
    ],
  };
}

export const PASS_BUBBLE: Bubble = { text: "📄 이어서 부탁해요!", tone: "done" };

/** A task ended. Off to the report box, unless the next task already started: then just a ✅ at the desk. */
export function reportScene(
  outcome: "done" | "failed",
  stillWorking: boolean,
  slot = 0,
): { desk: Bubble } | { script: Script } {
  const bubble: Bubble =
    outcome === "done" ? { text: "✅ 끝났어요!", tone: "done" } : { text: "😥 잘 안 됐어요…", tone: "error" };
  if (stillWorking) return { desk: bubble };
  return {
    script: {
    kind: "report",
    steps: [
      { do: "pose", pose: "stand" },
      // a few people reporting at once queue side by side instead of standing on one spot
      { do: "walk", to: { x: REPORT_SPOT.x + (slot % 3) * 26, y: REPORT_SPOT.y } },
      { do: "face", toward: REPORT_BOX },
      { do: "say", bubble, ms: 2600 },
      { do: "drop" },
      { do: "wait", ms: 2600 },
    ],
    },
  };
}

/** Leaving the company: a goodbye, then out of the door. */
export function leaveScript(): Script {
  return {
    kind: "leave",
    steps: [
      { do: "pose", pose: "stand" },
      { do: "say", bubble: { text: "👋 그동안 고마웠어요", tone: "work" }, ms: 60_000 },
      { do: "wait", ms: 900 },
      { do: "walk", to: DOOR },
      { do: "exit" },
    ],
  };
}

/** A colleague who is resting waves at a newcomer coming in from the door. */
export function waveScript(toward: Point, rng: () => number = Math.random): Script {
  return {
    kind: "wave",
    steps: [
      { do: "wait", ms: 200 + rng() * 600 },
      { do: "face", toward },
      { do: "pose", pose: "raising" },
      { do: "say", bubble: { text: "👋", tone: "work" }, ms: 1800 },
      { do: "wait", ms: 1800 },
      { do: "pose", pose: "stand" },
    ],
  };
}

/**
 * Which bubble a character shows. A question always; then work in progress; then bad news (a failed or
 * cancelled task: no scene repeats it); then the scene's own line (a report, a goodbye, a wave, small talk),
 * which wins over the lingering bubble of a finished task's result: otherwise "✅ 끝났어요!" at the report
 * box would always be hidden behind the 9-second result bubble.
 */
export function pickBubble(question: Bubble | undefined, work: Bubble | undefined, scene: Bubble | undefined) {
  if (question) return question;
  if (work && (work.tone === "work" || work.tone === "error")) return work;
  return scene ?? work;
}

/* ---------- small talk: emoji only ---------- */

export const CHAT_EMOJI = ["☕", "🍩", "😆", "🎵", "💡", "🌱"];
export const CHAT_GAP_MS = 60_000;
/** Apart this far, side by side, when they meet. */
const CHAT_SPACING = 30;

/** `pos` must be where the character really is: someone still walking (CSS transition) is not a candidate. */
export type Actor = { id: number; pos: Point; kind?: ScriptKind; walking?: boolean; roleEmoji: string };
export type Chat = { a: number; b: number; scripts: Record<number, Script> };

const pairKey = (a: number, b: number) => (a < b ? `${a}-${b}` : `${b}-${a}`);

/**
 * Maybe start one chat between two strolling employees in the lounge (at most one pair at a time,
 * the same pair at most once a minute). `recent` maps a pair key to when it last chatted.
 */
export function pickChat(actors: Actor[], now: number, rng: () => number, recent: Map<string, number>): Chat | null {
  if (actors.some((a) => a.kind === "chat")) return null;
  const free = actors.filter((a) => a.kind === "stroll" && !a.walking && inLounge(a.pos));
  const pairs: [Actor, Actor][] = [];
  for (let i = 0; i < free.length; i++)
    for (let j = i + 1; j < free.length; j++) {
      const last = recent.get(pairKey(free[i].id, free[j].id));
      if (last === undefined || now - last >= CHAT_GAP_MS) pairs.push([free[i], free[j]]);
    }
  if (pairs.length === 0) return null;
  const [a, b] = pairs[Math.floor(rng() * pairs.length)];
  return { a: a.id, b: b.id, scripts: chatScripts(a, b, rng) };
}

export function chatKey(c: Pick<Chat, "a" | "b">): string {
  return pairKey(c.a, c.b);
}

function chatScripts(a: Actor, b: Actor, rng: () => number): Record<number, Script> {
  // meet halfway, kept inside the lounge (in its middle if it is too narrow for two side by side)
  const lo = LOUNGE.x0 + CHAT_SPACING;
  const hi = LOUNGE.x1 - CHAT_SPACING;
  const mid = {
    x: lo <= hi ? Math.min(Math.max((a.pos.x + b.pos.x) / 2, lo), hi) : (LOUNGE.x0 + LOUNGE.x1) / 2,
    y: Math.min(Math.max((a.pos.y + b.pos.y) / 2, LOUNGE.y0), LOUNGE.y1),
  };
  const left = a.pos.x <= b.pos.x;
  const spotA = { x: mid.x + (left ? -CHAT_SPACING : CHAT_SPACING), y: mid.y };
  const spotB = { x: mid.x + (left ? CHAT_SPACING : -CHAT_SPACING), y: mid.y };
  // whoever arrives first waits for the other, then they take turns
  const ta = walkMs(a.pos, spotA);
  const tb = walkMs(b.pos, spotB);
  const start = Math.max(ta, tb);
  const pool = [...CHAT_EMOJI, a.roleEmoji, b.roleEmoji];
  const pick = () => pool[Math.floor(rng() * pool.length)];
  const turns = 2 + Math.floor(rng() * 2); // 2 or 3 lines
  const TURN = 1600;
  const lines = (first: boolean): Step[] => {
    const out: Step[] = [];
    for (let t = 0; t < turns; t++) {
      if ((t % 2 === 0) === first) out.push({ do: "say", bubble: { text: pick(), tone: "work" }, ms: TURN - 100 });
      out.push({ do: "wait", ms: TURN });
    }
    return out;
  };
  const noEmptyWaits = (steps: Step[]) => steps.filter((s) => !(s.do === "wait" && s.ms <= 0));
  return {
    [a.id]: {
      kind: "chat",
      with: b.id,
      steps: noEmptyWaits([{ do: "walk", to: spotA }, { do: "wait", ms: start - ta }, { do: "face", toward: spotB }, ...lines(true)]),
    },
    [b.id]: {
      kind: "chat",
      with: a.id,
      steps: noEmptyWaits([{ do: "walk", to: spotB }, { do: "wait", ms: start - tb }, { do: "face", toward: spotA }, ...lines(false)]),
    },
  };
}

/* ---------- less motion ---------- */

/** With motion reduced: no walking animation (the director places characters directly), no small talk. */
export function allowedWhenReduced(s: Script): boolean {
  return s.kind !== "chat";
}
