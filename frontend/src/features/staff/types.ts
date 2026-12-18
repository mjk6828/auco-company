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

/** Live messages owned by staff (see backend hub). */
export type StaffLiveMessage =
  | { type: "employee"; employee: Employee }
  | { type: "employee_removed"; employee_id: number; office_id: number };
