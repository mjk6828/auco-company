"use client";

import { useEffect, useRef, useState } from "react";
import { type Bubble, bubbleFromEvent, type WorkLiveMessage } from "@/features/work";
import { useLive } from "@/shared/live";

/** Speech bubbles over characters, driven by live work events. `say` shows one manually. */
export function useBubbles(officeId: number) {
  const [bubbles, setBubbles] = useState<Record<number, Bubble | undefined>>({});
  const timers = useRef<Record<number, ReturnType<typeof setTimeout>>>({});

  useEffect(() => {
    const t = timers.current;
    return () => Object.values(t).forEach(clearTimeout);
  }, []);

  function say(id: number, b: Bubble | undefined, ttl?: number) {
    clearTimeout(timers.current[id]);
    setBubbles((all) => ({ ...all, [id]: b }));
    if (ttl) timers.current[id] = setTimeout(() => setBubbles((all) => ({ ...all, [id]: undefined })), ttl);
  }

  useLive<WorkLiveMessage>((m) => {
    if (m.type === "task_event" && m.office_id === officeId) {
      const b = bubbleFromEvent(m.event);
      say(m.employee_id, b, b.tone === "work" ? undefined : 9000);
    } else if (m.type === "task" && m.task.office_id === officeId && m.task.status === "cancelled") {
      say(m.task.employee_id, { text: "🙅 업무가 취소됐어요", tone: "error" }, 5000);
    }
  });

  return { bubbles, say };
}
