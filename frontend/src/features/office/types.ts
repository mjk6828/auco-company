import type { Employee } from "@/features/staff";

export interface Office {
  id: number;
  name: string;
  workdir: string;
  theme: string;
  created_at: string;
}

/** Lobby row: an office with its people. */
export interface OfficeSummary extends Office {
  headcount: number;
  working: number;
  employees: Employee[];
}

export interface Health {
  ok: boolean;
  claude: { bin: string; path: string | null; version: string | null };
}
