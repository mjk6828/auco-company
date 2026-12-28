@AGENTS.md

# frontend (Next.js 16 · Feature 단위)

## 명령 (이 폴더에서)

- 개발: `pnpm dev --port 3000`. 3000번이 차 있으면 다른 포트를 쓴다. 백엔드 CORS는 localhost 전 포트를 허용한다.
- 검사: `pnpm exec tsc --noEmit` → `pnpm lint` → `pnpm test` → `pnpm build`. 넷 다 통과해야 완료다. (CI도 같은 순서로 돈다)
- 테스트: `pnpm test` (vitest). `model/`의 순수 로직은 옆에 `*.test.ts`를 둔다(예: `work/model/display.test.ts`). 컴포넌트·훅은 tsc·lint·build와 브라우저 확인으로 본다.
- `PageProps`나 `LayoutProps` 타입이 없다고 나오면 `pnpm exec next typegen`을 먼저 돌린다.
- 백엔드 주소: `NEXT_PUBLIC_API_URL` (기본값 `http://localhost:8000`)

## 폴더 구조

```
src/
├─ app/                        라우트만. 페이지는 feature의 공개 컴포넌트를 조립하는 얇은 껍데기
├─ features/
│  ├─ office/                  로비(Lobby: "어떤 일을 맡길까요?"·내 일 카드), 사무실 만들기/닫기, 바닥 테마, 헬스 체크, 🏢 본부 묶음(DivisionPanel: 본부 설정·팀 소개·카드의 본부 고르기, model/divisions),
│  │                           🎁 꾸러미(KitGallery: 목록·미리 보기·만들기·레시피의 📤 확인 후 PR 칩, useKits, model/kits), 📋 일 메모(OfficeMemoDialog: 아이콘·한 줄 목표·늘 지킬 규칙)
│  │                           ✨ 말로 만들기(KitWishDialog·useKitDraft → KitPreviewDialog의 초안 모드: KitDraftParts로 직원·단계 지시·예약 제안 고치기, useAccess, model/kitDraft)
│  ├─ office-floor/            사무실 화면(OfficeView): 맵·캐릭터 이동·말풍선, 직원 패널(EmployeePanel), 📥 보고함 창(ReportDialog), 머리의 사무실 이름 = 다른 사무실로 가는 메뉴(OfficeSwitcher, 본부별 묶음 model/switcher),
│  │                           연출 감독(hooks/useDirector)과 대본(model/choreography)
│  │                           — office·staff·work를 조립하는 유일한 feature
│  ├─ staff/                   직원 타입, 채용/수정 다이얼로그, 아바타(Avatar), 외모·모델·권한 프리셋,
│  │                           📇 직무(useRoles, RoleCardDialog, ✨ AI 초안 useRoleDraft). 직무 목록은 백엔드 `/api/roles`
│  ├─ work/                    업무 타입, 업무 일지 카드(TaskCard), 🙋 승인 카드(ApprovalCard: 쉬운 말 먼저, 명령은 "자세히", 🌐 이 사이트는 늘 허용,
│  │                           레시피 단계면 ✅ 허용하고 이 단계에서는 늘 … — model/stepGrant는 서버의 approval.step만 읽음, 기억하지 못한 이유 note는 EmployeePanel이 카드가 사라진 뒤에도 보여 줌), 업무 훅(📥 보고함 `useReports` 포함), 이벤트→말풍선 변환
│  ├─ divisions/               🏢 본부 보드(DivisionBoard: 본부 이슈 등록·본부 회의록·나누기 안 카드 SplitCard·팀 몫 진행판·본부 보고), model/board, 팀 정보는 /api/offices를 직접 읽음(office에 기대지 않음)
│  ├─ issues/                  📌 이슈 보드(IssueBoard)·상세·회의록·업무 계획 카드, 🐙 GitHub 가져오기(GitHubImport)·보고 올리기(GitHubReportPost: 미리 보기에서 고친 글만, 경고 문구), ✅ 완료의 GitHub 닫기 체크(기본 꺼짐), model/github: 링크는 github.com 이슈·댓글 주소만 href, 이슈 훅, 보드 계산
│  ├─ workflow/                📋 레시피(코드 이름은 workflow) 화면(WorkflowStudio: 레시피 카드 RecipeCard·편집·실행 보기),
│  │                           실행 보기(RunView: 단계 목록, 🙋 고르기 PickCard(후보는 에이전트 출력이라 글자로만, 번호와 task_id만 보냄; 편집기 스위치 ChooseBox(⭐ `auto_pick`), ▶ 옆 이번만 반대로 StartOther; 🔔 실행 알림 useRunAlerts·model/runAlerts — 문구는 우리 것과 레시피 이름만, 결과 글은 넣지 않음; 끝난 실행의 `pick_again`은 같은 카드로 🙋 다른 후보로 또 하기 → 새 실행을 엶), 그림은 "자세히", 🎁 결과물 카드(✏️ 글 고치기 ResultEditor: 블로그 모양만, 고친 글이 있으면 보기·복사·조각·파일이 모두 그 글을 씀, 저장 안 한 글은 sessionStorage에 남겨 이어 엶, model/resultEdit)·📋 복사·👍✏️👎 평가·💬 이 결과로 레시피 고치기(편집기를 열고 그 실행을 보며 바로 고치기,
│  │                           레시피가 지워진 실행엔 없음), 결과물 모양별 ResultTools: 📝 블로그 차례로 복사(BlogPanel: 제목 → 글·🎨 그림 조각 → 태그를 끝에 붙인 마지막 글, 네이버 글쓰기 열기 링크는 상수 주소만; 그림은 직원이 ```카드에 쓴 글·숫자를 앱이 canvas에 글자로만 그림 — model/blogCard 읽기·숫자 대조·배치, 색은 표지에 적힌 글 주제(`그림`)에 어울리는 것(FITTING)·표지 배치는 실행 번호로 시작하고(lookOf) 사용자가 바꾼 것은 localStorage, ✍️ 표지의 `꼴`(문답·목록·계산…)이 있으면 model/coverScenes의 19가지 모양 중 앞 실행들이 가장 오래 안 쓴 것(실행→모양은 localStorage `auco:cover-looks`), 손글씨 글꼴은 components/coverFonts를 그때만 받음, 배치는 model/cardLayout(장식 그림 없이 상자와 글자만: 표지·표·숫자 칸·막대·조건), 그리기는 components/blogCardImage; "## 본문"이 없으면 통째로 블로그용 복사)·📺 유튜브 칸별 복사·⬇️ 파일 저장, model/exportResult), WorkflowCanvas(SVG 화살표 + 노드 카드,
│  │                           📤 발행(components/Publish: 결과물 카드의 📤 올리기 미리 보기 — sticky Modal, 본문은 textarea 글만, PR 링크는 github.com PR 주소만 href —,
│  │                           레시피 카드의 발행 기록·🤖 제안·"자동 올리기를 껐어요", 편집 화면의 발행 단계·브랜치 칸; model/publish, usePublications·usePublishPreview),
│  │                           포인터 이벤트로 끌기·잇기), model/graph·geometry·run·schedule·aiDraft·publish·steps·recipe(단계 순서·결과물 노드·칸 안내·평가)·exportResult(블로그용 HTML·꾸밈 뺀 글·유튜브 칸·파일 이름), useWorkflows·useRuns·useRunDetail·최근 실행 묶기 RunList(레시피→조사 `again_of`→고른 것, model/runGroups)·useResults(🎁 결과물 보관함 ResultShelf, `?results=1`, model/shelf)·useSchedules·useWorkflowDraft,
│  │                           편집기(WorkflowEditor: 📋 목록 StepList가 기본·🧩 그림(고급) 전환, model/steps — 한 줄 레시피만 ↑↓·＋·🗑·↩ 다시 하기 줄, 배치는 백엔드 초안과 같은 가로 한 줄),
│  │                           🔀 갈림길(model/branch: 조건·그 밖에·↩ 다시 화살표, 백엔드와 같은 규칙 branchProblems·edgeProblems, tidyBranch, 결과물이 안 갈 수 있는지 mayBeSkipped;
│  │                           ↩ 화살표는 순서·한 줄·조상 계산에서 빠짐(forward). 🧩 화살표 누르면 EdgeInspector, 앞 노드로 끈 화살표는 조건을 적어야 생김,
│  │                           조건 말풍선은 글자로만; 실행 보기의 🔀 기록·직접 고르기 model/run의 pathLabel·choiceLine — 앱이 적은 이유는 에이전트 출력이라 글자로만),
│  │                           📦 레시피 파일(model/recipeFile: 내보내기 글 만들기·읽기·담당 짐작, RecipeExportDialog·RecipeImportDialog; 화면 쪽에서만 하고 저장은 평소 길로. 파일은 남의 데이터라 아는 칸만 읽고, 허락은 꺼진 채 보여 주고 사용자가 켠 것만),
│  │                           DraftDialog(＋ 새 레시피 = ✨ 말로 짜기 → 🙋 질문 많아야 3개(QuestionList, model/askFirst: 답한 것만 보냄, 붙여넣기면 📄 긴 글인지 물음) / 묻지 말고 바로 / 빈 레시피로 직접; 편집기 띠의 "이렇게 반영했어요"는 becauseLines, 글자로만), TalkBar(💬 말로 고치기: 편집기의 지금 레시피를 보내고 답은 편집기에만,
│  │                           바뀐 표시는 model/aiDraft의 diffRecipe로 앱이 비교, ↩ 고치기 전으로는 저장하면 비움, 📤 발행 설정·결과물 모양은 그대로,
│  │                           결과로 고치기면 "🎁 #N 실행 결과도 함께 보고" — workflow_id·run_id를 같이 보냄),
│  │                           ScheduleDialog(⏰ 예약), WorkflowBoard(사무실 화이트보드에서 여는 옆 패널)
│  │                           🔑 단계 허락(StepGrants: 📋 단계 카드·🧩 살펴보기의 "이 단계에서 묻지 않는 일" 칩과 ＋ 허락 더하기 — 묶음과 지난 실행에서 물어본 것만, 읽기 묶음(`all`)은 "모든 단계에" addGrantToAll,
│  │                           model/grants: 담당이 바뀌면 비움 clearMovedGrants, ✨·💬 답은 허락을 안 가져옴 keepGrants, useGrantKinds),
│  │                           🧪 무인 준비(ReadinessBox: ⏰ 예약 창과 🤖 제안 위, 🔑 늘 허용 고르기는 레시피 저장 — 경고만, 안 보이는 문자가 든 요청은 고르지 않음, useReadiness·readinessSummary, 레시피 카드의 🙋 배지는 켠 예약이나 🤖 자동 올리기가 있는 레시피만 불러옴)
│  ├─ usage/                   💰 사용량(숫자·우리 이름표만, 에이전트 글 없음): 사무실·로비 머리의 칩(UsageChip, 하루 알림이 넘으면 ⚠️·🔔 켠 브라우저엔 하루 한 번 알림)과 창(UsageDialog: 기간·🔋 구독 한도·하루 막대·나눠 보기·많이 쓴 5개·⚙️ 알림),
│  │                           useUsageSummary·useRunUsage·useRecipeUsage(업무가 끝나면 다시 불러옴), model/format(어림값·토큰 둘 다 pair, 한 주 어림 weekEstimate)
│  └─ skill/                   🧰 스킬 보관함(SkillLibrary: 가져오기·주소로 받기·검토·새 버전), 직원용 SkillPicker
└─ shared/
   ├─ api/                     HTTP 클라이언트 기반(fetch 래퍼, ApiError, API_URL)
   ├─ live/                    앱 전체에서 하나인 WebSocket과 useLive/useLiveStatus (메시지 봉투 타입만)
   ├─ text/                    에이전트가 쓴 글 검사(revealHidden: 안 보이는 문자 ⟨U+…⟩, isJoinedShell: 이어 붙인 셸 명령 — 백엔드 _SHELL_PLUMBING과 같음)
   └─ ui/                      Modal 등 도메인을 모르는 공용 UI
```

feature 하나의 내부 구조는 다음과 같다. 필요한 것만 만든다.

```
features/<name>/
├─ index.ts        공개 API. 밖에서는 이 파일만 import한다
├─ api.ts          이 feature의 엔드포인트 호출 (shared/api 사용)
├─ types.ts        이 feature의 도메인 타입 (백엔드 응답과 맞춤)
├─ model/          순수 로직: 변환·계산·상수 (React 없음, 테스트 대상)
├─ hooks/          데이터 불러오기와 실시간 구독 (useXxx)
└─ components/     화면 컴포넌트 (PascalCase.tsx)
```

## Feature 규칙

- **다른 feature는 `@/features/<name>`(index.ts)로만 import한다.** 내부 경로를 직접 import하지 않는다(예: `@/features/staff/components/Avatar` 금지). 필요한 것이 공개되어 있지 않으면 index.ts에서 내보낸다.
- **의존 방향:**
  - `app → features → shared`. `shared`는 `features`를 import하지 않는다.
  - feature 사이에 순환 의존을 만들지 않는다. 지금 그래프는 `skill`·`work` → (없음), `staff` → `skill`, `divisions` → (없음), `office` → `staff`·`skill`·`divisions`·`workflow`(✨ 초안의 빈칸·단계 순서·요일 이름, 만든 뒤 예약)·`usage`(로비 합계), `issues` → `staff`·`work`, `usage` → `work`(🔔 설정·업무 메시지), `workflow` → `staff`·`work`·`usage`, `office-floor` → `office`·`staff`·`work`·`issues`·`workflow`·`skill`·`divisions`·`usage`다. 이 방향을 거꾸로 만들지 않는다.
- **실시간 메시지 타입은 그 메시지를 소유한 feature에 둔다.** 예: `StaffLiveMessage`(employee, employee_removed, role, role_removed), `WorkLiveMessage`(task, task_event, approval), `SkillLiveMessage`(skill, skill_removed), `WorkflowLiveMessage`(workflow, workflow_removed, run, publication, schedule, schedule_removed), `DivisionLiveMessage`(division_issue, division_note). 구독할 때는 `useLive<StaffLiveMessage>(...)`처럼 필요한 유니언을 지정한다. 새 메시지를 추가하면 백엔드 hub와 소유 feature의 타입을 같이 고친다.
- 두 개 이상의 feature가 같은 코드를 쓰게 되면 `shared`로 옮긴다. 이때 도메인 지식은 빼고 옮긴다. 도메인 지식이 있는 코드라면 소유 feature 하나를 정하고 공개 API로 내보낸다.
- **HTTP 호출은 feature의 `api.ts`에서만** 한다. 컴포넌트는 hooks를 통해 데이터를 받는다. 컴포넌트에서 `fetch`나 `WebSocket`을 직접 만들지 않는다. 실시간 데이터는 `shared/live`의 `useLive`/`useLiveStatus`로만 받는다.
- 순수 로직(상태→말풍선, 좌표 계산, 프리셋, 경로 조각)은 `model/`에 두고 테스트를 붙인다. 컴포넌트 파일에 섞지 않는다.
- `app/`의 페이지에는 로직을 두지 않는다. 요청 데이터(`params`, `useSearchParams`)는 `<Suspense>` 안에서 읽는다. Cache Components가 켜져 있기 때문이다. 모르는 API는 `node_modules/next/dist/docs/`에서 확인한다.

## 코드 규칙

- 에이전트가 만든 글(말풍선, 업무 일지, 보고서, 레시피 결과물, 승인 요청의 명령 원문과 쉬운 말)과 남이 쓴 스킬(SKILL.md, 설명, 파일 이름)은 텍스트로만 렌더링한다. HTML이나, 마크다운을 HTML로 바꾼 결과를 넣지 않는다. 예외는 📝 블로그용 복사뿐이다: `workflow/model/exportResult`의 `blogHtml`·`blogPieces`가 글 전체를 먼저 이스케이프한 뒤 정해진 태그(h2·h3·p·strong·em·ul·ol·li·blockquote·br·table·tbody·tr·th·td·span·hr, 속성은 상수 스타일뿐, http(s) 링크만 `<a>`)만 만들고, 그 HTML은 클립보드에만 넣고 화면에는 그리지 않는다.
- `any`를 쓰지 않는다. 바깥에서 온 값은 `unknown`으로 받아 좁힌다.
- lint의 `react-hooks/set-state-in-effect`를 지킨다. 대상이 바뀔 때 상태를 초기화하려면 effect 대신 `key`로 컴포넌트를 다시 만든다(`office-floor`의 `EmployeePanel`, `work`의 `useEmployeeTasks` 참고).
- **맵 위 캐릭터는 감독(`office-floor/hooks/useDirector.ts`의 `Stage`)만 움직인다.** `Walker`는 받은 위치·자세·말풍선을 그리기만 한다.
  - 무엇을 할지는 `model/choreography.ts`의 대본(Step 데이터)과 순수 함수로 정하고 테스트한다. 새 연출은 `ScriptKind`와 `PRIORITY`에 자리를 정하고 대본 함수를 더한다.
  - 실제로 일어난 일(실시간 메시지)에만 반응한다. 장식(잡담)은 이모지만 쓰고 글자를 넣지 않는다. 에이전트의 글을 연출 대사로 쓰지 않는다.
  - 상태(질문 > 일 > 산책)가 연출보다 먼저다. 말풍선 우선순위는 `pickBubble`(질문 > 진행 중 업무 > 실패·취소 > 연출 대사 > 끝난 업무 결과).
  - "연출 줄이기"(`useLessMotion`)일 때는 걷기·잡담 없이 말풍선만. 맵에 `.less-motion`이 붙어 반복 애니메이션도 꺼진다. 새 애니메이션은 이 클래스 아래에서 꺼지는지 확인한다.
  - `Stage`는 React 밖 클래스라 `hooks/useDirector.test.ts`에서 가짜 타이머로 테스트한다(훅·컴포넌트 중 예외).
  - 회의실(`MEETING_SEATS`, `MEETING_TABLE`)과 📌 게시판(`BOARD`)도 `layout.ts` 상수. 회의 중인 이슈의 팀장·참석자는 `Standing.meeting`(자리 번호)이 생겨 기본 대본이 `meet`이 된다(질문 > 회의 > 일). 회의 차례가 끝나도 보고함에 가지 않는다. 계획이 시작되면(planned → in_progress) 팀장이 `handoff` 대본으로 담당자 책상을 돈다. 🧩 워크플로우 노드가 시작되면(`workflow`의 `runPasses`, 처음 본 실행은 기록만) 끝난 앞 노드 직원이 `pass` 대본(`Stage.nodePass`)으로 그 직원 책상에 📄를 들고 간다(보고함 걸음 대신, `REPORT_SETTLE_MS` 뒤에. 갈래는 한 사람이 한 곳만: 마지막 것).
- 맵 좌표(타일 48px, 18×11, 책상·라운지·보고함 위치)는 `office-floor/model/layout.ts`에 상수로만 둔다. 책상 수 `DESK_COUNT`(8)는 백엔드 `MAX_DESKS`와 맞춘다.
- 스타일:
  - 공통 클래스(`.card`, `.btn-*`, `.input`, `.label`)와 애니메이션은 `app/globals.css`에 둔다.
  - 제목은 `font-display`(Jua)를 쓴다.
  - 파스텔 톤, 둥근 모서리, 아래 그림자로 "눌리는" 버튼 느낌을 유지한다.
