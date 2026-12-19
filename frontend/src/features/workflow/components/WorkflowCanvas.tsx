"use client";

import { useRef, useState } from "react";
import { Avatar, type Employee } from "@/features/staff";
import { GRID, NODE_H, NODE_W, type Point, canvasSize, curve, inPort, middle, outPort, snap } from "../model/geometry";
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
          </defs>
          {edges.map((edge) => {
            const a = byId.get(edge.source);
            const b = byId.get(edge.target);
            if (!a || !b) return null;
            const on =
              selected?.kind === "edge" && selected.source === edge.source && selected.target === edge.target;
            const d = curve(outPort(a), inPort(b));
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
                  stroke={on || flowing(edge) ? "#ff8a5c" : "#c9b8a6"}
                  strokeWidth={on ? 3.5 : 2.5}
                  markerEnd={on || flowing(edge) ? "url(#wf-arrow-on)" : "url(#wf-arrow)"}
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

        {editable &&
          selected?.kind === "edge" &&
          (() => {
            const a = byId.get(selected.source);
            const b = byId.get(selected.target);
            if (!a || !b) return null;
            const m = middle(outPort(a), inPort(b));
            return (
              <button
                type="button"
                className="absolute z-20 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-line bg-white px-2 py-0.5 text-xs shadow hover:bg-[#fff1ec]"
                style={{ left: m.x, top: m.y }}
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
                {n.confirm && <span title="넘기기 전에 확인">✋</span>}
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
              {edges.some((e) => e.target === n.id) && (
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
