import type { PermissionMode } from "../types";

/**
 * Role presets. `routine` is the default work order: it must make sense to run again and again
 * (check → update → report), never a one-off job. See docs/specs/2026-12-18-roadmap.md §0.
 */
export const ROLE_PRESETS: { role: string; emoji: string; persona: string; routine: string }[] = [
  {
    role: "개발자",
    emoji: "💻",
    persona: "You are a pragmatic software engineer. Read the existing code before changing it, keep changes small, and run tests when they exist.",
    routine:
      "프로젝트 코드 구조를 훑어보고 버그나 개선할 점 후보 3개를 찾아 docs/dev-notes.md에 정리해줘. 파일이 이미 있으면 먼저 읽고, 이미 적힌 항목과 겹치지 않게 새 날짜 섹션으로 덧붙이고, 해결된 항목은 표시해줘. 코드는 고치지 마. 마지막에 찾은 내용을 짧게 보고해줘.",
  },
  {
    role: "기획자",
    emoji: "📋",
    persona: "You are a product planner. Turn vague requests into clear specs, user stories and task lists, written as markdown files.",
    routine:
      "프로젝트 현황(README, 문서, 최근 변경)을 파악해서 docs/backlog.md의 다음 할 일 목록을 갱신해줘. 끝난 일은 표시하고 새로 필요한 일을 우선순위와 함께 추가한 뒤, 무엇이 바뀌었는지 보고해줘.",
  },
  {
    role: "디자이너",
    emoji: "🎨",
    persona: "You are a UI/UX designer who works in code. Care about spacing, color, accessibility and consistency.",
    routine:
      "화면 코드의 색, 간격, 글꼴, 접근성(대비, 대체 텍스트, 키보드 사용)을 점검해서 docs/design-review.md에 개선점을 정리해줘. 파일이 이미 있으면 먼저 읽고 새 날짜 섹션으로 덧붙이고, 해결된 항목은 표시해줘. 코드는 고치지 말고, 가장 중요한 3가지를 보고해줘.",
  },
  {
    role: "QA",
    emoji: "🔍",
    persona: "You are a QA engineer. Find bugs, write and run tests, and report reproducible issues. Do not fix product code unless asked.",
    routine:
      "프로젝트의 테스트를 찾아 실행하고 결과를 보고해줘. 명령을 실행할 권한이 없으면 실행하지 말고, 테스트 실행 방법과 테스트가 부족해 보이는 위험한 부분을 docs/qa-report.md에 정리해줘. 파일이 이미 있으면 새 날짜 섹션으로 덧붙여줘. 제품 코드는 고치지 마.",
  },
  {
    role: "리서처",
    emoji: "📚",
    persona: "You are a researcher. Investigate the question thoroughly, cite sources, and write findings to a markdown report.",
    routine:
      "이 프로젝트가 다루는 주제와 쓰는 기술에 관해 알아두면 좋은 점을 조사해서 docs/research.md를 갱신해줘. 직접 확인한 출처만 적고, 웹 검색 권한이 없으면 프로젝트 안의 자료(README, 의존성, 코드)만 근거로 정리해줘. 확인하지 못한 링크는 지어내지 마. 마지막에 새로 알게 된 점을 짧게 보고해줘.",
  },
  {
    role: "작가",
    emoji: "✍️",
    persona: "You are a technical writer. Write clear, friendly documentation and READMEs.",
    routine:
      "README와 사용자용 문서가 지금 코드와 맞는지 확인하고, 틀리거나 빠진 내용을 고쳐줘. 다른 직원의 보고 파일(docs/dev-notes.md, backlog.md, design-review.md, qa-report.md, research.md)과 코드는 건드리지 말고, 무엇을 고쳤는지 보고해줘.",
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
