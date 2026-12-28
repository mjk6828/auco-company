"use client";

import { useRef, useState } from "react";
import { Avatar, type Employee } from "@/features/staff";
import { edgeKey, isConditional, whenOf } from "../model/branch";
import { GRID, NODE_H, NODE_W, type Point, backCurve, backMiddle, canvasSize, curve, inPort, middle, outPort, snap } from "../model/geometry";
import type { NodeState, WorkflowEdge, WorkflowNode } from "../types";

export type Selection = { kind: "node"; id: string } | { kind: "edge"; source: string; target: string } | null;

/** Drag data type for employees dragged in from the drawer. */
export const EMPLOYEE_DRAG = "application/x-auco-employee";

const STATE_LOOK: Record<NodeState, { label: string; cls: string }> = {
  pending: { label: "⏳ 기다림", cls: "border-line bg-white text-ink-soft" },
  running: { label: "🏃 일하는 중", cls: "wf-bounce border-[#ffcf4a] bg-[#fff6cf]" },
  waiting: { label: "✋ 확인 기다림", cls: "border-[#ff8fb1] bg-[#ffe6ee]" },
  done: { label: "✅ 끝", cls: "border-[#7cc9a0] bg-[#e8f8ef]" },
  failed: { label: "😵 실패", cls: "border-[#ee8a8a] bg-[#ffecec]" },
  skipped: { label: "⏭️ 안 함", cls: "border-line bg-white opacity-50" },
  choosing: { label: "🤔 길 고르는 중", cls: "border-[#b9a6ff] bg-[#f3efff]" },
  pick: { label: "🙋 길 골라 주세요", cls: "border-[#ff8fb1] bg-[#ffe6ee]" },
  passed: { label: "➖ 안 감", cls: "border-dashed border-line bg-white opacity-50" },
};

export { STATE_LOOK };

const ASKING_LOOK = { label: "🙋 승인 기다림", cls: "border-[#ffd36e] bg-[#fffaf0]" };

interface Props {
  nodes: WorkflowNode[];
  edges: WorkflowEdge[];
  employees: Employee[];
  selected: Selection;
  onSelect: (s: Selection) => void;
  /** Drawing mode: drag to move, drag a port to connect, drop employees in. Without it: look only. */
  editable?: boolean;
  onMove?: (id: string, x: number, y: number) => void;
  onConnect?: (source: string, target: string) => void;
  onDisconnect?: (source: string, target: string) => void;
  onRemove?: (id: string) => void;
  onDropEmployee?: (employeeId: number, x: number, y: number) => void;
  /** A run's node states (look-only mode). */
  states?: Record<string, NodeState>;
  /** Nodes whose employee waits for the owner's 🙋 approval (look-only mode). */
  asking?: Set<string>;
  /** Per-node problems, shown as a red outline. */
  problems?: Record<string, string[]>;
  /** 🔀 per-arrow problems ("a>b"), shown in red (a ↩ still waiting for its condition, …). */
  edgeProblems?: Record<string, string[]>;
}

/** 🔀 the words on an arrow's bubble (null: a plain arrow has none). Text only. */
function bubbleOf(e: WorkflowEdge): string | null {
  if (e.again) return `↩ ${whenOf(e) || "조건을 적어 주세요"}`;
  if (e.otherwise) return "그 밖에";
  return isConditional(e) ? whenOf(e) : null;
}

type Drag = { id: string; from: Point; at: Point; moved: boolean };

/** The 🧩 canvas: node cards over an SVG of arrows. No library: pointer events only. */
export function WorkflowCanvas({
  nodes,
  edges,
  employees,
  selected,
  onSelect,
  editable = false,
  onMove,
  onConnect,
  onDisconnect,
  onRemove,
  onDropEmployee,
  states,
  asking,
  problems,
  edgeProblems,
}: Props) {
  const plane = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const [link, setLink] = useState<{ from: string; to: Point } | null>(null);
  const [dropping, setDropping] = useState(false);
  const size = canvasSize(nodes);
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const people = new Map(employees.map((e) => [e.id, e]));

  function local(clientX: number, clientY: number): Point {
    const r = plane.current?.getBoundingClientRect();
    return { x: clientX - (r?.left ?? 0), y: clientY - (r?.top ?? 0) };
  }

  function nodeAt(clientX: number, clientY: number): string | null {
    const el = document.elementFromPoint(clientX, clientY)?.closest<HTMLElement>("[data-node]");
    return el?.dataset.node ?? null;
  }

  // ---------- nodes ----------

  function down(e: React.PointerEvent, n: WorkflowNode) {
    if (e.button !== 0) return;
    if (!editable) return onSelect({ kind: "node", id: n.id });
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { id: n.id, from: { x: e.clientX, y: e.clientY }, at: { x: n.x, y: n.y }, moved: false };
  }

  function move(e: React.PointerEvent) {
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.from.x;
    const dy = e.clientY - d.from.y;
    if (!d.moved && Math.hypot(dx, dy) < 4) return;
    d.moved = true;
    onMove?.(d.id, snap(d.at.x + dx), snap(d.at.y + dy));
  }

  function up() {
    const d = drag.current;
    drag.current = null;
    if (d && !d.moved) onSelect({ kind: "node", id: d.id });
  }

  function key(e: React.KeyboardEvent, n: WorkflowNode) {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      return onSelect({ kind: "node", id: n.id });
    }
    if (!editable) return;
    const step = e.shiftKey ? GRID * 4 : GRID;
    const go: Record<string, Point> = {
      ArrowLeft: { x: -step, y: 0 },
      ArrowRight: { x: step, y: 0 },
      ArrowUp: { x: 0, y: -step },
      ArrowDown: { x: 0, y: step },
    };
    if (go[e.key]) {
      e.preventDefault();
      onMove?.(n.id, n.x + go[e.key].x, n.y + go[e.key].y);
    } else if (e.key === "Delete" || e.key === "Backspace") {
      e.preventDefault();
      onRemove?.(n.id);
    }
  }

  // ---------- arrows ----------

  function portDown(e: React.PointerEvent, n: WorkflowNode) {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    setLink({ from: n.id, to: local(e.clientX, e.clientY) });
  }

  function portMove(e: React.PointerEvent) {
    if (link) setLink({ ...link, to: local(e.clientX, e.clientY) });
  }

  function portUp(e: React.PointerEvent) {
    if (!link) return;
    const target = nodeAt(e.clientX, e.clientY);
    setLink(null);
    if (target && target !== link.from) onConnect?.(link.from, target);
  }

  // ---------- employees dropped in ----------

  function dragOver(e: React.DragEvent) {
    if (!editable || !e.dataTransfer.types.includes(EMPLOYEE_DRAG)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "copy";
    setDropping(true);
  }

  function drop(e: React.DragEvent) {
    setDropping(false);
    const id = Number(e.dataTransfer.getData(EMPLOYEE_DRAG));
    if (!editable || !id) return;
    e.preventDefault();
    const p = local(e.clientX, e.clientY);
    onDropEmployee?.(id, snap(p.x - NODE_W / 2), snap(p.y - NODE_H / 2));
  }

  const flowing = (edge: WorkflowEdge) =>
    states?.[edge.target] === "running" && (states?.[edge.source] === "done" || states?.[edge.source] === "waiting");

  return (
    <div
      className={`wf-grid relative h-full overflow-auto rounded-3xl border-2 bg-[#fffdf8] ${dropping ? "border-brand" : "border-line"}`}
      onDragOver={dragOver}
      onDragLeave={() => setDropping(false)}
      onDrop={drop}
      onPointerDown={(e) => e.target === e.currentTarget && onSelect(null)}
    >
      <div
        ref={plane}
        className="relative"
        style={{ width: size.width, height: size.height }}
        onPointerDown={(e) => e.target === e.currentTarget && onSelect(null)}
      >
        <svg className="pointer-events-none absolute inset-0" width={size.width} height={size.height} aria-hidden>
          <defs>
            <marker id="wf-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto">
              <path d="M0 0 L10 5 L0 10 z" fill="#c9b8a6" />
            </marker>
            <marker id="wf-arrow-on" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto">
              <path d="M0 0 L10 5 L0 10 z" fill="#ff8a5c" />
            </marker>
            <marker id="wf-arrow-bad" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto">
              <path d="M0 0 L10 5 L0 10 z" fill="#e25d5d" />
            </marker>
          </defs>
          {edges.map((edge) => {
            const a = byId.get(edge.source);
            const b = byId.get(edge.target);
            if (!a || !b) return null;
            const on =
              selected?.kind === "edge" && selected.source === edge.source && selected.target === edge.target;
            const bad = (edgeProblems?.[edgeKey(edge)]?.length ?? 0) > 0;
            const d = edge.again ? backCurve(a, b) : curve(outPort(a), inPort(b));
            const hot = on || flowing(edge);
            return (
              <g key={`${edge.source}>${edge.target}`}>
                <path
                  d={d}
                  fill="none"
                  stroke="transparent"
                  strokeWidth={16}
                  className="pointer-events-auto cursor-pointer"
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    onSelect({ kind: "edge", source: edge.source, target: edge.target });
                  }}
                />
                <path
                  d={d}
                  fill="none"
                  stroke={hot ? "#ff8a5c" : bad ? "#e25d5d" : edge.again ? "#a48fe0" : "#c9b8a6"}
                  strokeWidth={on ? 3.5 : 2.5}
                  strokeDasharray={edge.again ? "7 5" : undefined}
                  markerEnd={hot ? "url(#wf-arrow-on)" : bad ? "url(#wf-arrow-bad)" : "url(#wf-arrow)"}
                  className={flowing(edge) ? "wf-flow" : undefined}
                />
              </g>
            );
          })}
          {link && byId.get(link.from) && (
            <path
              d={curve(outPort(byId.get(link.from)!), link.to)}
              fill="none"
              stroke="#ff8a5c"
              strokeWidth={2.5}
              strokeDasharray="6 6"
            />
          )}
        </svg>

        {edges.map((edge) => {
          const a = byId.get(edge.source);
          const b = byId.get(edge.target);
          const text = bubbleOf(edge);
          if (!a || !b || text === null) return null;
          const m = edge.again ? backMiddle(a, b) : middle(outPort(a), inPort(b));
          const bad = edgeProblems?.[edgeKey(edge)];
          const on = selected?.kind === "edge" && selected.source === edge.source && selected.target === edge.target;
          const from = people.get(byId.get(edge.source)?.employee_id ?? -1)?.name ?? "직원 없음";
          const to = people.get(byId.get(edge.target)?.employee_id ?? -1)?.name ?? "직원 없음";
          return (
            <button
              key={`bubble ${edgeKey(edge)}`}
              type="button"
              aria-pressed={on}
              aria-label={`${from}에서 ${to}(으)로 가는 ${edge.again ? "↩ 다시 " : ""}화살표: ${text}${bad ? `, 고칠 것: ${bad.join(" ")}` : ""}`}
              title={bad?.join("\n") ?? text}
              className={`absolute z-20 max-w-[180px] -translate-x-1/2 -translate-y-1/2 truncate rounded-full border-2 px-2 py-0.5 text-[11px] shadow-sm ${
                bad
                  ? "border-[#e25d5d] bg-[#ffecec] text-[#c24a4a]"
                  : edge.again
                    ? "border-[#c9b8ff] bg-[#f6f2ff]"
                    : "border-line bg-white"
              } ${on ? "ring-4 ring-[#ffc7b3]" : ""}`}
              style={{ left: m.x, top: m.y }}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={() => onSelect({ kind: "edge", source: edge.source, target: edge.target })}
              onKeyDown={(e) => {
                if (editable && (e.key === "Delete" || e.key === "Backspace")) {
                  e.preventDefault();
                  onDisconnect?.(edge.source, edge.target);
                  onSelect(null);
                }
              }}
            >
              {text}
            </button>
          );
        })}

        {editable &&
          selected?.kind === "edge" &&
          (() => {
            const edge = edges.find((x) => x.source === selected.source && x.target === selected.target);
            const a = byId.get(selected.source);
            const b = byId.get(selected.target);
            if (!edge || !a || !b) return null;
            const m = edge.again ? backMiddle(a, b) : middle(outPort(a), inPort(b));
            // under the arrow's bubble when it has one
            const top = bubbleOf(edge) === null ? m.y : m.y + 26;
            return (
              <button
                type="button"
                className="absolute z-20 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-line bg-white px-2 py-0.5 text-xs shadow hover:bg-[#fff1ec]"
                style={{ left: m.x, top }}
                onClick={() => {
                  onDisconnect?.(selected.source, selected.target);
                  onSelect(null);
                }}
              >
                🗑️ 화살표 빼기
              </button>
            );
          })()}

        {nodes.map((n) => {
          const who = n.employee_id !== null ? people.get(n.employee_id) : undefined;
          const state = states?.[n.id];
          const asks = asking?.has(n.id) ?? false;
          const look = asks ? ASKING_LOOK : state ? STATE_LOOK[state] : null;
          const wrong = problems?.[n.id];
          const on = selected?.kind === "node" && selected.id === n.id;
          return (
            <div
              key={n.id}
              data-node={n.id}
              role="button"
              tabIndex={0}
              aria-label={`${who?.name ?? "직원 없음"} 노드${look ? `, ${look.label}` : ""}${wrong ? `, 고칠 것: ${wrong.join(" ")}` : ""}`}
              aria-pressed={on}
              title={wrong?.join("\n")}
              className={`absolute z-10 flex select-none flex-col gap-1 rounded-2xl border-2 px-3 py-2 shadow-[0_3px_0_#e8dccb] outline-none transition-shadow focus-visible:ring-4 focus-visible:ring-[#ffd2c2] ${
                look ? look.cls : "border-line bg-white"
              } ${wrong ? "!border-[#e25d5d]" : ""} ${on ? "ring-4 ring-[#ffc7b3]" : ""} ${editable ? "cursor-grab active:cursor-grabbing" : "cursor-pointer"}`}
              style={{ left: n.x, top: n.y, width: NODE_W, height: NODE_H, touchAction: "none" }}
              onPointerDown={(e) => down(e, n)}
              onPointerMove={move}
              onPointerUp={up}
              onPointerCancel={() => (drag.current = null)}
              onKeyDown={(e) => key(e, n)}
            >
              <div className="flex items-center gap-2">
                {who ? (
                  <Avatar {...who} size={26} />
                ) : (
                  <span className="flex h-[35px] w-[26px] items-center justify-center text-lg">❔</span>
                )}
                <span className="min-w-0 flex-1 truncate font-display text-sm">
                  {who ? `${who.name} ${who.role_emoji}` : "직원 없음"}
                </span>
                {n.confirm && <span title={n.auto_pick ? "앱이 첫 번째 후보로 이어 하기" : n.choose ? "끝나면 내가 고르기" : "넘기기 전에 확인"}>{n.auto_pick ? "⭐" : n.choose ? "🙋" : "✋"}</span>}
                {wrong && <span className="text-[#e25d5d]" aria-hidden>⚠️</span>}
              </div>
              <p className="line-clamp-2 text-xs leading-snug text-ink-soft">{n.prompt.trim() || "할 일을 적어 주세요"}</p>
              {look && <span className="absolute -top-3 right-2 rounded-full bg-white px-2 text-[10px] shadow-sm">{look.label}</span>}
              {editable && (
                <span
                  role="presentation"
                  title="끌어서 다음 노드에 놓으면 화살표가 생겨요"
                  className="absolute -right-[9px] top-1/2 h-4 w-4 -translate-y-1/2 cursor-crosshair rounded-full border-2 border-white bg-brand shadow hover:scale-125"
                  onPointerDown={(e) => portDown(e, n)}
                  onPointerMove={portMove}
                  onPointerUp={portUp}
                  onPointerCancel={() => setLink(null)}
                  onLostPointerCapture={() => setLink(null)}
                />
              )}
              {edges.some((e) => e.target === n.id && !e.again) && (
                <span className="absolute -left-[7px] top-1/2 h-3 w-3 -translate-y-1/2 rounded-full border-2 border-white bg-[#c9b8a6]" aria-hidden />
              )}
            </div>
          );
        })}

        {nodes.length === 0 && (
          <p className="pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 text-center text-sm text-ink-soft">
            {editable ? "왼쪽에서 직원을 끌어다 놓거나 ＋를 눌러 노드를 만들어요" : "노드가 없어요"}
          </p>
        )}
      </div>
    </div>
  );
}
