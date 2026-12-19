"use client";

import { useLayoutEffect, useRef, useState } from "react";
import { theme as getTheme } from "@/features/office";
import { Avatar, type Employee } from "@/features/staff";
import type { Approval, Bubble } from "@/features/work";
import { type ActorView, useDirector } from "../hooks/useDirector";
import { askBubble, pickBubble } from "../model/choreography";
import type { Issue } from "@/features/issues";
import { BOARD, DESKS, DOOR, H, MEETING_SEATS, MEETING_TABLE, REPORT_BOX, TILE, W, WALL, WHITEBOARD } from "../model/layout";

/* ---------- one character (the director in useDirector moves it; this only draws) ---------- */

function Walker({
  actor,
  bubble: workBubble,
  asking,
  selected,
  onClick,
}: {
  actor: ActorView;
  bubble?: Bubble;
  /** An approval request waiting for the owner: hand up, ❗, and a short bubble. */
  asking?: Approval;
  selected: boolean;
  onClick: () => void;
}) {
  const { emp, pos, dur, walking, facingLeft, pose, leaving, drop } = actor;
  // what is really going on comes first: a question, then work bubbles, then the scene's own bubble.
  // short on purpose: neighbours' bubbles must not cover each other; the request itself is in the panel
  const bubble = pickBubble(asking ? askBubble(actor.asking ?? "fresh") : undefined, workBubble, actor.bubble);
  const seated = pose === "typing" && !walking;
  return (
    <div
      className={`absolute ${leaving ? "pointer-events-none" : "cursor-pointer"}`}
      style={{
        left: pos.x,
        top: pos.y,
        transform: "translate(-50%, -100%)",
        // "none" (not 0ms) when there is no walk: only that cancels a transition already running (less motion)
        transition: dur > 0 ? `left ${dur}ms linear, top ${dur}ms linear` : "none",
        // characters behind a desk (seated) must render under it
        zIndex: seated ? Math.round(pos.y) : Math.round(pos.y) + 60,
      }}
      onClick={onClick}
    >
      {bubble && (
        <div
          key={bubble.text}
          className={`bubble absolute bottom-full left-1/2 w-max max-w-[220px] rounded-2xl border-2 px-2.5 py-1.5 text-[11px] leading-snug shadow-sm ${
            asking ? "mb-7" : "mb-1"
          } ${
            bubble.tone === "ask"
              ? "border-[#ffd36e] bg-[#fffaf0] font-semibold"
              : bubble.tone === "done"
                ? "border-[#bfe8cf] bg-[#effbf3]"
                : bubble.tone === "error"
                  ? "border-[#f5c6c6] bg-[#fff2f2]"
                  : "border-line bg-white"
          }`}
          style={{ transform: "translateX(-50%)" }}
        >
          <span className="line-clamp-2 break-all">{bubble.text}</span>
          <span className="absolute -bottom-[7px] left-1/2 h-3 w-3 -translate-x-1/2 rotate-45 border-b-2 border-r-2 border-inherit bg-inherit" />
        </div>
      )}
      {drop !== undefined && (
        // the report goes into the box (the box is on the side the character faces)
        <span
          key={drop}
          className="paper-drop absolute top-1/3 text-base"
          style={{ [facingLeft ? "right" : "left"]: "100%" }}
          aria-hidden
        >
          📄
        </span>
      )}
      {asking && (
        <div
          className="ask-mark absolute bottom-full left-1/2 mb-0.5 flex h-6 w-6 items-center justify-center rounded-full bg-[#ffb020] font-display text-sm text-white shadow-[0_2px_0_#d88a00]"
          style={{ transform: "translateX(-50%)" }}
          role="img"
          aria-label={`${emp.name} 승인 대기`}
        >
          !
        </div>
      )}
      <div
        className={`rounded-full transition ${selected ? "drop-shadow-[0_0_6px_#ff8f70]" : ""}`}
        style={{ transform: facingLeft ? "scaleX(-1)" : undefined }}
      >
        <Avatar
          {...emp}
          size={44}
          walking={walking}
          typing={seated}
          raising={pose === "raising" && !walking}
          sad={emp.status === "error"}
          crown={emp.is_lead}
        />
      </div>
      <div
        className={`absolute left-1/2 top-full mt-0.5 -translate-x-1/2 whitespace-nowrap rounded-full px-2 py-[1px] text-[11px] text-white ${
          selected ? "bg-brand" : "bg-[#3d3a4b]/75"
        }`}
        style={{ visibility: seated ? "hidden" : "visible" }}
      >
        {emp.role_emoji} {emp.name}
      </div>
    </div>
  );
}

/* ---------- furniture ---------- */

function Desk({ x, y, on, owner, accent }: { x: number; y: number; on: boolean; owner?: Employee; accent: string }) {
  return (
    <div className="absolute" style={{ left: x - 50, top: y - 22, width: 100, zIndex: Math.round(y) + 30 }}>
      {/* monitor */}
      <div className="absolute left-[2px] top-[-28px] h-[28px] w-[34px] rounded-md border-[3px] border-[#5c5670] bg-[#5c5670]">
        <div className={`h-full w-full rounded-sm ${on ? "screen-on bg-[#bfe9ff]" : "bg-[#47425a]"}`}>
          {on && (
            <div className="space-y-[3px] p-[3px]">
              <div className="h-[2px] w-4/5 rounded bg-[#5aa9e6]" />
              <div className="h-[2px] w-3/5 rounded bg-[#f49ac2]" />
              <div className="h-[2px] w-2/3 rounded bg-[#5aa9e6]" />
            </div>
          )}
        </div>
        <div className="mx-auto mt-[1px] h-[4px] w-[10px] bg-[#5c5670]" />
      </div>
      {/* desk top + front */}
      <div className="h-[22px] rounded-t-lg bg-[#f3d6ae] shadow-[inset_0_-3px_0_#e8c191]" />
      <div className="h-[26px] rounded-b-lg bg-[#dcb184] px-2 pt-1">
        {owner ? (
          <div className="truncate rounded-md bg-white/80 px-1 text-center text-[10px] leading-4" style={{ color: accent }}>
            {owner.role_emoji} {owner.name}
          </div>
        ) : (
          <div className="text-center text-[10px] leading-4 text-[#a98058]">빈 자리</div>
        )}
      </div>
    </div>
  );
}

/** 📥 where employees drop their reports when a task ends: opens the report box. */
function ReportBox({ onOpen }: { onOpen?: () => void }) {
  return (
    <button
      type="button"
      className="absolute flex flex-col items-center transition hover:-translate-y-0.5"
      style={{ left: REPORT_BOX.x - 22, top: REPORT_BOX.y - 40, width: 44, zIndex: REPORT_BOX.y }}
      onClick={onOpen}
      aria-label="보고함 열기"
      title="보고함: 직원들이 끝낸 일의 보고"
    >
      <div className="h-[6px] w-8 rounded-t-md bg-[#5c5670]" />
      <div className="flex h-[30px] w-11 items-center justify-center rounded-lg bg-[#ffcf8a] text-base shadow-[0_3px_0_#e8a95c]">📥</div>
      <div className="mt-0.5 rounded bg-white/80 px-1 text-[9px] leading-3 text-[#a98058]">보고함</div>
    </button>
  );
}

/** 🗣️ the meeting room (upper right): a table with five chairs, the lead's at the left end. */
function MeetingRoom({ active }: { active: boolean }) {
  return (
    <>
      <div className="absolute rounded-[28px] bg-[#e9e4ff] ring-[6px] ring-[#dcd4ff]" style={{ left: 628, top: 104, width: 214, height: 172, zIndex: 1 }} />
      <div className="absolute rounded-lg bg-white/90 px-2 py-0.5 font-display text-[11px] text-[#7a52c7]" style={{ left: 640, top: 110, zIndex: 2 }}>
        🗣️ 회의실{active ? " · 회의 중" : ""}
      </div>
      {MEETING_SEATS.map((s, i) => (
        <div key={i} className="absolute h-4 w-6 rounded-md bg-[#b9a8ef]" style={{ left: s.x - 12, top: s.y - 14, zIndex: Math.round(s.y) - 1 }} />
      ))}
      <div
        className="absolute rounded-2xl bg-[#f3d6ae] shadow-[0_4px_0_#dcb184]"
        style={{ left: MEETING_TABLE.x - 48, top: MEETING_TABLE.y - 24, width: 96, height: 46, zIndex: MEETING_TABLE.y + 22 }}
      >
        <div className="pt-2 text-center text-sm">{active ? "📝" : "🌷"}</div>
      </div>
    </>
  );
}

/** 📌 the issue board on the back wall: opens the board. */
function IssueBoardPin({ waiting, onOpen }: { waiting: number; onOpen?: () => void }) {
  return (
    <button
      type="button"
      className="absolute flex h-14 w-16 flex-col items-center justify-center rounded-lg border-4 border-[#c99a6b] bg-[#fff3d9] shadow-sm transition hover:-translate-y-0.5"
      style={{ left: BOARD.x - 32, top: BOARD.y, zIndex: 5 }}
      onClick={onOpen}
      aria-label={`이슈 보드 열기${waiting ? ` (확인할 이슈 ${waiting}개)` : ""}`}
    >
      <span className="text-lg leading-none">📌</span>
      <span className="font-display text-[10px] text-[#a98058]">이슈</span>
      {waiting > 0 && (
        <span className="absolute -right-2 -top-2 flex h-5 min-w-5 items-center justify-center rounded-full bg-[#ff7a59] px-1 text-[10px] font-bold text-white">
          {waiting}
        </span>
      )}
    </button>
  );
}

/** 🧩 the workflow whiteboard on the back wall: a doodle of nodes once there are workflows; opens the list. */
function Whiteboard({ count, flowing, waiting, onOpen }: { count: number; flowing: number; waiting: number; onOpen?: () => void }) {
  return (
    <button
      type="button"
      className="absolute flex flex-col items-center rounded-lg border-4 border-[#b9c7d8] bg-white shadow-sm transition hover:-translate-y-0.5"
      style={{ left: WHITEBOARD.x, top: WHITEBOARD.y, width: WHITEBOARD.w, height: WHITEBOARD.h, zIndex: 5 }}
      onClick={onOpen}
      aria-label={`워크플로우 보드 열기 (${count}개${flowing ? `, 도는 실행 ${flowing}개` : ""}${waiting ? `, 확인할 실행 ${waiting}개` : ""})`}
    >
      <svg viewBox="0 0 100 36" className="mt-1 h-9 w-[92px]" aria-hidden>
        {count > 0 ? (
          <g fill="none" strokeWidth="2.5" strokeLinecap="round">
            <path d="M24 18 C36 18 38 9 50 9 M24 18 C36 18 38 27 50 27 M62 9 C72 9 72 18 80 18 M62 27 C72 27 72 18 80 18" stroke="#9fb6d6" />
            <rect x="8" y="12" width="16" height="12" rx="4" fill="#ffd59a" stroke="none" />
            <rect x="48" y="3" width="15" height="12" rx="4" fill="#bfe6d4" stroke="none" />
            <rect x="48" y="21" width="15" height="12" rx="4" fill="#ffc6d6" stroke="none" />
            <rect x="80" y="12" width="14" height="12" rx="4" fill="#c9d8ff" stroke="none" />
          </g>
        ) : (
          <path d="M14 22 q10 -12 20 0 t20 0 t20 0" fill="none" stroke="#d5deea" strokeWidth="2.5" strokeLinecap="round" />
        )}
      </svg>
      <span className="font-display text-[10px] leading-3 text-[#6f86a6]">🧩 워크플로우</span>
      {waiting > 0 && (
        <span className="absolute -right-2 -top-2 flex h-5 min-w-5 items-center justify-center rounded-full bg-[#ff7a59] px-1 text-[10px] font-bold text-white">
          {waiting}
        </span>
      )}
      {flowing > 0 && (
        <span className="absolute -left-2 -top-2 flex h-5 items-center rounded-full bg-[#3d8fd6] px-1.5 text-[10px] font-bold text-white">
          🏃 {flowing}
        </span>
      )}
      {/* marker tray */}
      <span className="absolute -bottom-2 left-1/2 h-1.5 w-16 -translate-x-1/2 rounded-full bg-[#b9c7d8]" />
    </button>
  );
}

function Lounge() {
  return (
    <>
      {/* rug */}
      <div className="absolute rounded-[40px] bg-[#ffe1e8] ring-[6px] ring-[#ffd0dc]" style={{ left: 628, top: 292, width: 214, height: 198, zIndex: 1 }} />
      <div className="absolute rounded-lg bg-white/90 px-2 py-0.5 font-display text-[11px] text-ink-soft" style={{ left: 640, top: 298, zIndex: 2 }}>☕ 라운지</div>
      {/* sofa */}
      <div className="absolute" style={{ left: 660, top: 448, width: 150, zIndex: 490 }}>
        <div className="h-7 rounded-xl bg-[#ffb7c5] shadow-[0_3px_0_#e8879b]" />
        <div className="-mt-1 h-5 rounded-b-2xl bg-[#ff9fb2]" />
      </div>
      {/* coffee machine */}
      <div className="absolute" style={{ left: 806, top: 300, zIndex: 330 }}>
        <div className="steam absolute -top-3 left-2 text-xs opacity-60">♨</div>
        <div className="h-10 w-9 rounded-lg bg-[#8f8aa3] shadow-[0_3px_0_#6f6a83]">
          <div className="mx-auto pt-1.5 text-center text-sm">☕</div>
        </div>
      </div>
      {/* plants */}
      {[{ l: 846, t: 290 }, { l: 600, t: 470 }, { l: 846, t: 470 }].map((p, i) => (
        <div key={i} className="absolute text-3xl" style={{ left: p.l - 16, top: p.t - 30, zIndex: p.t }}>🪴</div>
      ))}
      {/* low table */}
      <div className="absolute rounded-xl bg-[#f3d6ae] shadow-[0_3px_0_#dcb184]" style={{ left: 700, top: 360, width: 70, height: 34, zIndex: 360 }}>
        <div className="pt-1 text-center text-sm">🍩</div>
      </div>
    </>
  );
}

/* ---------- the map ---------- */

export function OfficeMap({
  name,
  themeKey,
  employees,
  bubbles,
  asking,
  lessMotion = false,
  issues = [],
  waitingIssues = 0,
  onBoard,
  workflowCount = 0,
  waitingRuns = 0,
  flowingRuns = 0,
  onWorkflows,
  onReports,
  selectedId,
  onSelect,
}: {
  name: string;
  themeKey: string;
  employees: Employee[];
  bubbles: Record<number, Bubble | undefined>;
  /** The first open approval request of each employee, by employee id. */
  asking: Map<number, Approval>;
  /** "연출 줄이기": no walking about or small talk, bubbles only */
  lessMotion?: boolean;
  /** The office's issues: who is in the meeting room, and the lead's walks. */
  issues?: Issue[];
  /** Issues waiting for the owner (badge on the 📌 board). */
  waitingIssues?: number;
  onBoard?: () => void;
  /** 🧩 how many saved workflows, how many runs wait for the owner; the whiteboard opens the list. */
  workflowCount?: number;
  waitingRuns?: number;
  /** 🏃 runs flowing right now. */
  flowingRuns?: number;
  onWorkflows?: () => void;
  /** 📥 보고함 clicked */
  onReports?: () => void;
  selectedId: number | null;
  onSelect: (id: number | null) => void;
}) {
  const t = getTheme(themeKey);
  const wrap = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);

  useLayoutEffect(() => {
    const el = wrap.current;
    if (!el) return;
    // fit the width, but keep the whole floor visible without scrolling
    const fit = () => setScale(Math.min(el.clientWidth / W, (window.innerHeight - 190) / H, 1.4));
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    window.addEventListener("resize", fit);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", fit);
    };
  }, []);

  const byDesk = new Map(employees.map((e) => [e.desk, e]));
  const cast = useDirector(employees, asking, lessMotion, issues);
  const meeting = issues.some((i) => i.status === "meeting");

  return (
    <div ref={wrap} className="w-full">
      <div style={{ height: H * scale, width: W * scale }} className="relative mx-auto">
        <div
          className={`absolute left-0 top-0 origin-top-left overflow-hidden rounded-[28px] border-[6px] shadow-[0_8px_0_rgba(0,0,0,0.08)] ${
            lessMotion ? "less-motion" : ""
          }`}
          style={{ width: W, height: H, transform: `scale(${scale})`, borderColor: t.wall }}
          onClick={(e) => e.target === e.currentTarget && onSelect(null)}
        >
          {/* floor */}
          <div
            className="absolute inset-0"
            style={{ background: `repeating-conic-gradient(${t.floorA} 0 25%, ${t.floorB} 0 50%) 0 0/${TILE * 2}px ${TILE * 2}px` }}
            onClick={() => onSelect(null)}
          />
          {/* back wall */}
          <div className="absolute inset-x-0 top-0" style={{ height: WALL, background: t.wall, zIndex: 2 }}>
            <div className="absolute inset-x-0 bottom-0 h-3 bg-black/5" />
            {[150, 330, 510].map((x) => (
              <div key={x} className="absolute top-4 h-12 w-24 rounded-lg border-4 border-white/80 bg-[#d8f1ff]" style={{ left: x }}>
                <div className="absolute inset-y-0 left-1/2 w-1 -translate-x-1/2 bg-white/80" />
                <div className="float absolute left-3 top-1 text-xs">☁️</div>
              </div>
            ))}
            <div className="absolute left-6 top-5 rounded-xl bg-white px-3 py-1.5 font-display text-sm shadow" style={{ color: t.accent }}>
              {name}
            </div>
            <div className="absolute right-[200px] top-4 flex h-11 w-11 items-center justify-center rounded-full border-4 border-white bg-[#fffaf2] text-lg">🕒</div>
          </div>
          {/* door */}
          <div className="absolute rounded-t-xl bg-[#c99a6b]" style={{ left: DOOR.x - 30, top: H - 14, width: 60, height: 14, zIndex: 3 }} />
          {/* furniture */}
          {DESKS.map((d, i) => (
            <Desk key={i} {...d} owner={byDesk.get(i)} on={byDesk.get(i)?.status === "working"} accent={t.accent} />
          ))}
          <MeetingRoom active={meeting} />
          <Lounge />
          <ReportBox onOpen={onReports} />
          <IssueBoardPin waiting={waitingIssues} onOpen={onBoard} />
          <Whiteboard count={workflowCount} flowing={flowingRuns} waiting={waitingRuns} onOpen={onWorkflows} />
          {/* people */}
          {cast.map((a) => (
            <Walker
              key={a.emp.id}
              actor={a}
              bubble={bubbles[a.emp.id]}
              asking={asking.get(a.emp.id)}
              selected={selectedId === a.emp.id}
              onClick={() => onSelect(a.emp.id)}
            />
          ))}
          {employees.length === 0 && (
            <div className="absolute inset-0 flex items-center justify-center" style={{ zIndex: 999 }}>
              <div className="card px-6 py-4 text-center">
                <div className="text-3xl">🪑</div>
                <p className="mt-1 font-display">아직 아무도 출근하지 않았어요</p>
                <p className="text-sm text-ink-soft">오른쪽 위 ‘직원 채용’으로 첫 동료를 데려와 보세요!</p>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
