import type { Employee } from "@/features/staff";

export interface Office {
  id: number;
  name: string;
  workdir: string;
  theme: string;
  created_at: string;
  /** 🏢 the division it belongs to (null: none). */
  division_id?: number | null;
  /** One line about the team (the "내 일" card's goal), shown to other teams' leads in division meetings. */
  blurb?: string;
  /** 📋 the "내 일" card's emoji (default 🏠). */
  icon?: string;
  /** 📋 일 메모: the owner's standing rules every employee follows in every work here (≤1000, multi-line). */
  brief?: string;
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

/** 🎁 꾸러미: an example office (employees + 📋 recipes) to copy (backend kit/interface/router.py `kit_json`). */
export interface Kit {
  id: string;
  icon: string;
  name: string;
  goal: string;
  brief: string;
  /** True: the owner picks a project folder they already have (no folder is made). */
  own_folder: boolean;
  /** The folder it would make for the kit's own name; null when `own_folder`. */
  folder: string | null;
  roles: KitRole[];
  recipes: KitRecipe[];
}

export interface KitRole {
  name: string;
  role: string;
  emoji: string;
  model: string;
  access: string;
  /** 권한 묶음 name, e.g. "자료 찾기". */
  access_label: string;
}

export interface KitRecipe {
  title: string;
  about: string;
  steps: number;
  /** 채울 칸 names. */
  fields: string[];
  /** 📤 발행 단계 it is made with: "confirm" = a GitHub PR after the owner checks it. */
  publish?: "ready" | "confirm";
}

export interface KitInstall {
  name?: string;
  icon?: string;
  /** null / left out: the kit's own memo. */
  brief?: string | null;
  /** null: make the new folder (refused for `own_folder` kits). */
  workdir?: string | null;
}

export interface KitMade {
  office_id: number;
  workdir: string;
  employee_ids: number[];
  workflow_ids: number[];
}

/** 🎁 a kit in its file's shape (backend kit/domain/kit.py `kit_doc`): a ✨ draft is changed and sent back as this. */
export interface KitDoc {
  id: string;
  icon: string;
  name: string;
  goal: string;
  brief: string;
  theme: string;
  own_folder: boolean;
  roles: KitDocRole[];
  recipes: KitDocRecipe[];
}

export interface KitDocRole {
  /** What the recipe steps point at; never changed. */
  key: string;
  name: string;
  role: string;
  emoji: string;
  /** 업무 스타일: becomes the employee's standing instructions. */
  persona: string;
  model: string;
  /** 📋 권한 묶음 key. */
  access: string;
  look: { skin: string; hair: string; hair_style: number; shirt: string };
}

export interface KitDocRecipe {
  title: string;
  about: string;
  /** blank → its guide on the run form. */
  fields: Record<string, { hint: string; example: string }>;
  nodes: KitDocNode[];
  edges: { source: string; target: string }[];
  deliverable: string | null;
}

export interface KitDocNode {
  id: string;
  /** A KitDocRole key. */
  role: string;
  prompt: string;
  confirm: boolean;
  x: number;
  y: number;
}

/** ✨ 말로 만들기's answer: nothing is made yet. */
export interface KitDraft {
  kit: Kit & { doc: KitDoc };
  /** A suggested weekly time (0 = Monday), or null. Only made if the owner ticks it. */
  schedule: { days: number[]; at: string } | null;
  advice: string;
}

/** 📋 권한 묶음 (GET /api/access). */
export interface AccessKit {
  key: string;
  label: string;
  about: string;
}
