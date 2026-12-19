import type { Employee } from "@/features/staff";

export interface Office {
  id: number;
  name: string;
  workdir: string;
  theme: string;
  created_at: string;
  /** 🏢 the division it belongs to (null: none). */
  division_id?: number | null;
  /** One line about the team, shown to other teams' leads in division meetings. */
  blurb?: string;
}

/** 🏢 본부: offices grouped so several teams can work on one thing together. */
export interface Division {
  id: number;
  name: string;
  emoji: string;
  /** That office's 👑 lead heads the division (null: nobody yet). */
  head_office_id: number | null;
  office_ids: number[];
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

/** One level of the work-folder picker. Only folder names, never files. */
export interface FolderListing {
  path: string;
  parent: string | null;
  home: string;
  folders: string[];
  truncated: boolean;
}
