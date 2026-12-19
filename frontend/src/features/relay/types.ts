import type { Task } from "@/features/work";

/** running: the current step works · waiting: done, the owner looks before handing off · failed: stopped. */
export type RelayStatus = "running" | "waiting" | "done" | "failed" | "cancelled";

/** One step: who, and the owner's own order. */
export interface RelayStep {
  employee_id: number;
  prompt: string;
}

/** 🔗 이어 달리기 (backend work/application/relays.py `RelayView`). */
export interface Relay {
  id: number;
  office_id: number;
  title: string;
  steps: RelayStep[];
  confirm_each: boolean;
  status: RelayStatus;
  /** The current step (0-based). */
  at: number;
  failure: string | null;
  created_at: string;
  updated_at: string;
}

export interface RelayDetail {
  relay: Relay;
  /** Every task the relay made, oldest first (a retried step has more than one). Results are agent output. */
  tasks: Task[];
}

/** What the "새 이어 달리기" form holds. `employee_id` 0 = nobody picked yet. */
export interface RelayDraft {
  title: string;
  steps: RelayStep[];
  confirm_each: boolean;
}

/** Live messages owned by relay (see backend work/infrastructure/live.py). */
export type RelayLiveMessage = { type: "relay"; relay: Relay };
