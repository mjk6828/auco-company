"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { theme as getTheme } from "@/features/office";
import { Avatar, roleEmoji, type Employee } from "@/features/staff";
import type { Approval, Bubble } from "@/features/work";
import { DESKS, DOOR, H, SEAT, TILE, W, WALL, randomLoungeSpot } from "../model/layout";

/* ---------- one walking character ---------- */

function Walker({
  emp,
  bubble: workBubble,
  asking,
  selected,
  onClick,
}: {
  emp: Employee;
  bubble?: Bubble;
  /** An approval request waiting for the owner: hand up, ❗, and the question as the bubble. */
  asking?: Approval;
  selected: boolean;
  onClick: () => void;
}) {
  // short on purpose: neighbours' bubbles must not cover each other; the request itself is in the panel
  const bubble: Bubble | undefined = asking ? { text: "🙋 확인해 주세요!", tone: "ask" } : workBubble;
  const [pos, setPos] = useState(DOOR);
  const [dur, setDur] = useState(0);
  const [walking, setWalking] = useState(false);
  const [facingLeft, setFacingLeft] = useState(false);
  const posRef = useRef(pos);
  const working = emp.status === "working";

  function walkTo(target: { x: number; y: number }) {
    const from = posRef.current;
    const dist = Math.hypot(target.x - from.x, target.y - from.y);
    if (dist < 2) return 0;
    const ms = (dist / 90) * 1000; // 90 px/s
    setFacingLeft(target.x < from.x);
    setDur(ms);
    setWalking(true);
    setPos(target);
    posRef.current = target;
    return ms;
  }

  // Working → go sit at the desk. Otherwise wander around the lounge.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    let alive = true;
    const arrive = (ms: number, then?: () => void) => {
      timer = setTimeout(() => {
        if (!alive) return;
        setWalking(false);
        then?.();
      }, ms);
    };
    if (working) {
      arrive(walkTo(SEAT(emp.desk)));
    } else {
      const wander = () => {
        const ms = walkTo(randomLoungeSpot());
        arrive(ms, () => {
          timer = setTimeout(wander, 2500 + Math.random() * 5000);
        });
      };
      // first stroll in from the door after a small random delay
      timer = setTimeout(wander, 300 + Math.random() * 1200);
    }
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [working, emp.desk]);

  // asking: stand up at the desk with a hand raised, in front of it so the hand shows
  const seated = working && !walking && !asking;
  return (
    <div
      className="absolute cursor-pointer"
      style={{
        left: pos.x,
        top: pos.y,
        transform: "translate(-50%, -100%)",
        transition: `left ${dur}ms linear, top ${dur}ms linear`,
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
          raising={!!asking && !walking}
          sad={emp.status === "error"}
        />
      </div>
      <div
        className={`absolute left-1/2 top-full mt-0.5 -translate-x-1/2 whitespace-nowrap rounded-full px-2 py-[1px] text-[11px] text-white ${
          selected ? "bg-brand" : "bg-[#3d3a4b]/75"
        }`}
        style={{ visibility: seated ? "hidden" : "visible" }}
      >
        {roleEmoji(emp.role)} {emp.name}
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
            {roleEmoji(owner.role)} {owner.name}
          </div>
        ) : (
          <div className="text-center text-[10px] leading-4 text-[#a98058]">빈 자리</div>
        )}
      </div>
    </div>
  );
}

function Lounge() {
  return (
    <>
      {/* rug */}
      <div className="absolute rounded-[40px] bg-[#ffe1e8] ring-[6px] ring-[#ffd0dc]" style={{ left: 628, top: 220, width: 214, height: 270, zIndex: 1 }} />
      {/* sofa */}
      <div className="absolute" style={{ left: 660, top: 118, width: 150, zIndex: 150 }}>
        <div className="h-8 rounded-t-2xl bg-[#ff9fb2]" />
        <div className="-mt-1 h-7 rounded-xl bg-[#ffb7c5] shadow-[0_3px_0_#e8879b]" />
      </div>
      {/* coffee machine */}
      <div className="absolute" style={{ left: 806, top: 300, zIndex: 330 }}>
        <div className="steam absolute -top-3 left-2 text-xs opacity-60">♨</div>
        <div className="h-10 w-9 rounded-lg bg-[#8f8aa3] shadow-[0_3px_0_#6f6a83]">
          <div className="mx-auto pt-1.5 text-center text-sm">☕</div>
        </div>
      </div>
      {/* plants */}
      {[{ l: 846, t: 118 }, { l: 600, t: 470 }, { l: 846, t: 470 }].map((p, i) => (
        <div key={i} className="absolute text-3xl" style={{ left: p.l - 16, top: p.t - 30, zIndex: p.t }}>🪴</div>
      ))}
      {/* low table */}
      <div className="absolute rounded-xl bg-[#f3d6ae] shadow-[0_3px_0_#dcb184]" style={{ left: 700, top: 336, width: 70, height: 34, zIndex: 336 }}>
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
  selectedId,
  onSelect,
}: {
  name: string;
  themeKey: string;
  employees: Employee[];
  bubbles: Record<number, Bubble | undefined>;
  /** The first open approval request of each employee, by employee id. */
  asking: Map<number, Approval>;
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

  return (
    <div ref={wrap} className="w-full">
      <div style={{ height: H * scale, width: W * scale }} className="relative mx-auto">
        <div
          className="absolute left-0 top-0 origin-top-left overflow-hidden rounded-[28px] border-[6px] shadow-[0_8px_0_rgba(0,0,0,0.08)]"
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
            <div className="absolute right-6 top-4 rounded-lg bg-white/90 px-2 py-1 font-display text-xs text-ink-soft">☕ 라운지</div>
          </div>
          {/* door */}
          <div className="absolute rounded-t-xl bg-[#c99a6b]" style={{ left: DOOR.x - 30, top: H - 14, width: 60, height: 14, zIndex: 3 }} />
          {/* furniture */}
          {DESKS.map((d, i) => (
            <Desk key={i} {...d} owner={byDesk.get(i)} on={byDesk.get(i)?.status === "working"} accent={t.accent} />
          ))}
          <Lounge />
          {/* people */}
          {employees.map((e) => (
            <Walker
              key={e.id}
              emp={e}
              bubble={bubbles[e.id]}
              asking={asking.get(e.id)}
              selected={selectedId === e.id}
              onClick={() => onSelect(e.id)}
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
