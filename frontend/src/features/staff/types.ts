export type EmployeeStatus = "idle" | "working" | "error";
export type PermissionMode = "default" | "acceptEdits" | "bypassPermissions" | "plan";

export interface AvatarLook {
  skin: string;
  hair: string;
  hair_style: number;
  shirt: string;
}

export interface Employee extends AvatarLook {
  id: number;
  office_id: number;
  name: string;
  role: string;
  /** Copied from the role card when hired: removing the card later changes nothing. */
  role_emoji: string;
  persona: string;
  /** Default work order, run with "▶ 기본 업무". Empty means none. */
  routine: string;
  /** "항상 허용" rules saved from approvals, e.g. "Bash(npm test)". Passed to claude as --allowedTools. */
  allowed_tools: string[];
  /** 🧰 skill library ids (reviewed ones only; given to claude as the auco-skills plugin) */
  skills: number[];
  model: string;
  permission_mode: PermissionMode;
  desk: number;
  /** 👑 the office's team lead (at most one per office): takes issues to the meeting room. */
  is_lead: boolean;
  status: EmployeeStatus;
  session_id: string | null;
  created_at: string;
}

/** 📇 A role to hire from: one of the built-in roles (`id` null, not editable) or one the owner made. */
export interface RoleCard {
  id: number | null;
  builtin: boolean;
  name: string;
  emoji: string;
  persona: string;
  routine: string;
  /** Recommended skills the card keeps (built-in roles keep none). */
  skills: number[];
  /** Usable skills to suggest when hiring with this role (built-in roles: matched by name). */
  recommended_skills: number[];
  updated_at: string | null;
}

/** What a card is made or edited from. */
export interface RoleCardInput {
  name: string;
  emoji: string;
  persona: string;
  routine: string;
  skills: number[];
}

/** ✨ AI로 채우기: a draft for the card form (agent output: shown as text, saved only when the owner saves). */
export interface RoleDraft {
  emoji: string;
  persona: string;
  routine: string;
  skills: number[];
}

/** Live messages owned by staff (see backend hub). */
export type StaffLiveMessage =
  | { type: "employee"; employee: Employee }
  | { type: "employee_removed"; employee_id: number; office_id: number }
  | { type: "role"; role: RoleCard }
  | { type: "role_removed"; role_id: number };
