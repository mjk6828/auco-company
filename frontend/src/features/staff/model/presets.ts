import type { PermissionMode } from "../types";

/** Built-in roles and the owner's role cards come from the backend (`/api/roles`, see useRoles). */

export const SKINS = ["#FFE3CC", "#FFD9B8", "#F1C09A", "#D99E73", "#A9714B", "#7A4E33"];
export const HAIRS = ["#2E2522", "#5B3A29", "#A0643C", "#E8C170", "#F2A0B6", "#8FB8F0", "#B39DDB", "#EDEDED"];
export const SHIRTS = ["#7CC6FE", "#FFB5A7", "#B8E0B8", "#FFD97D", "#CDB4DB", "#FF9AA2", "#9ADCD6", "#F7F7F7"];
export const HAIR_STYLES = [0, 1, 2, 3];

export const MODELS = [
  { value: "sonnet", label: "Sonnet · 균형" },
  { value: "opus", label: "Opus · 똑똑함" },
  { value: "haiku", label: "Haiku · 빠름" },
  { value: "fable", label: "Fable · 최고 성능" },
];

export const PERMISSIONS: { value: PermissionMode; label: string; hint: string }[] = [
  {
    value: "acceptEdits",
    label: "파일 수정 허용",
    hint: "작업 폴더 안의 파일 편집은 바로 하고, 명령 실행처럼 승인이 필요한 일은 손을 들고 물어봐요 🙋",
  },
  { value: "plan", label: "계획만", hint: "아무것도 바꾸지 않고 계획만 세워요." },
  {
    value: "default",
    label: "하나하나 물어보기",
    hint: "파일 읽기 말고는 파일 쓰기·명령 실행 모두 손을 들고 물어봐요 🙋",
  },
  {
    value: "bypassPermissions",
    label: "전부 허용 ⚠",
    hint: "묻지 않고 명령 실행을 포함한 모든 도구를 써요. 믿을 수 있는 폴더에서만!",
  },
];

export function randomLook() {
  const pick = <T,>(a: T[]) => a[Math.floor(Math.random() * a.length)];
  return { skin: pick(SKINS), hair: pick(HAIRS), hair_style: pick(HAIR_STYLES), shirt: pick(SHIRTS) };
}
