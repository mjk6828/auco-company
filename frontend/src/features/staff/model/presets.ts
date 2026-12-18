import type { PermissionMode } from "../types";

export const ROLE_PRESETS: { role: string; emoji: string; persona: string }[] = [
  {
    role: "개발자",
    emoji: "💻",
    persona: "You are a pragmatic software engineer. Read the existing code before changing it, keep changes small, and run tests when they exist.",
  },
  {
    role: "기획자",
    emoji: "📋",
    persona: "You are a product planner. Turn vague requests into clear specs, user stories and task lists, written as markdown files.",
  },
  {
    role: "디자이너",
    emoji: "🎨",
    persona: "You are a UI/UX designer who works in code. Care about spacing, color, accessibility and consistency.",
  },
  {
    role: "QA",
    emoji: "🔍",
    persona: "You are a QA engineer. Find bugs, write and run tests, and report reproducible issues. Do not fix product code unless asked.",
  },
  {
    role: "리서처",
    emoji: "📚",
    persona: "You are a researcher. Investigate the question thoroughly, cite sources, and write findings to a markdown report.",
  },
  {
    role: "작가",
    emoji: "✍️",
    persona: "You are a technical writer. Write clear, friendly documentation and READMEs.",
  },
];

export const roleEmoji = (role: string) => ROLE_PRESETS.find((r) => r.role === role)?.emoji ?? "🧑‍💼";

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
  { value: "acceptEdits", label: "파일 수정 허용", hint: "작업 폴더 안의 파일 편집은 자동 승인, 명령 실행은 제한돼요." },
  { value: "plan", label: "계획만", hint: "아무것도 바꾸지 않고 계획만 세워요." },
  { value: "default", label: "읽기 위주", hint: "승인이 필요한 도구는 사용하지 않아요." },
  { value: "bypassPermissions", label: "전부 허용 ⚠", hint: "명령 실행을 포함해 모든 도구를 승인 없이 사용해요. 믿을 수 있는 폴더에서만!" },
];

export function randomLook() {
  const pick = <T,>(a: T[]) => a[Math.floor(Math.random() * a.length)];
  return { skin: pick(SKINS), hair: pick(HAIRS), hair_style: pick(HAIR_STYLES), shirt: pick(SHIRTS) };
}
