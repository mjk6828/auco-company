/** Shapes of the backend's skill context (backend/app/skill/application/use_cases.py). */

export type SkillStatus = "pending" | "active" | "disabled";
export type SourceKind = "local" | "github" | "zip";

/** A newer version waiting for review. */
export interface SkillUpdate {
  ref: string;
  name: string;
  description: string;
  has_scripts: boolean;
  stripped_keys: string[];
  content_hash: string;
}

export interface Skill {
  id: number;
  /** what claude calls it: auco-skills:<slug> */
  slug: string;
  name: string;
  description: string;
  source_kind: SourceKind;
  source_location: string;
  source_ref: string;
  status: SkillStatus;
  has_scripts: boolean;
  /** front-matter settings taken out of SKILL.md (allowed-tools, hooks, …) */
  stripped_keys: string[];
  content_hash: string;
  update: SkillUpdate | null;
  created_at: string | null;
  updated_at: string | null;
}

export interface SkillFile {
  path: string;
  size: number;
  executable: boolean;
}

export interface SkillVersion {
  files: SkillFile[];
  skill_md: string;
  skill_md_cut: boolean;
}

export interface SkillDetail extends SkillVersion {
  skill: Skill;
  update: SkillVersion | null;
  changes: { added: string[]; removed: string[]; changed: string[] } | null;
}

export interface LocalSkill {
  key: string;
  name: string;
  description: string;
  origin: string;
  imported: boolean;
}

export interface Skipped {
  key: string;
  reason: string;
}

export interface ImportResult {
  added: Skill[];
  skipped: Skipped[];
}

export interface Candidate {
  path: string;
  name: string;
  description: string;
  files: number;
  has_scripts: boolean;
  stripped_keys: string[];
  imported: boolean;
  /** why it cannot be added ("" = it can) */
  error: string;
}

export interface FetchResult {
  token: string;
  source: string;
  ref: string;
  candidates: Candidate[];
}

export interface UpdateCheck {
  found: boolean;
  skill: Skill;
}

/** Live messages owned by skill (see backend skill/infrastructure/live.py). */
export type SkillLiveMessage = { type: "skill"; skill: Skill } | { type: "skill_removed"; skill_id: number };
