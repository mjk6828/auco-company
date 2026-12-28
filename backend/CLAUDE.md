# backend (FastAPI · DDD)

## 명령 (이 폴더에서)

- 설치: `python3 -m venv .venv && .venv/bin/pip install -e '.[dev]'` (테스트·린트 도구 포함)
- 실행: `make backend`(루트) 또는 `AUTOCO_MCP_URL=http://127.0.0.1:8000/mcp .venv/bin/uvicorn app.main:app --reload --port 8000 --timeout-graceful-shutdown 5`. 포트를 바꾸면 `AUTOCO_MCP_URL`도 같이 바꾼다(직원 claude가 승인을 물으러 오는 주소). graceful 타임아웃이 없으면 대기 중인 승인 요청 때문에 종료·리로드가 멈춘다.
- 임시 데이터로 실행: `AUTOCO_DATA_DIR=<임시폴더> .venv/bin/uvicorn app.main:app --port 8000`
- DB 마이그레이션 (Alembic, 이 폴더에서):
  - 적용: 서버가 시작할 때 자동으로 `upgrade head`. 수동은 `.venv/bin/alembic upgrade head`
  - 새 마이그레이션: 모델(`<context>/infrastructure/repository.py`의 `*Row`)을 고친 뒤 `.venv/bin/alembic revision --autogenerate --rev-id 000N -m "설명"`. 생성된 파일은 반드시 읽고 고친다.
  - 모델과 마이그레이션 일치 확인: `.venv/bin/alembic check` ("No new upgrade operations detected."가 나와야 함)
  - 임시 DB로 하려면 앞에 `AUTOCO_DATA_DIR=<임시폴더>`를 붙인다. 기본값은 실제 데이터 `data/`다.
- 린트·포맷: `.venv/bin/ruff check .` 와 `.venv/bin/ruff format --check .` (고치기: `ruff check --fix .`, `ruff format .`). 설정은 `pyproject.toml`, `migrations/versions/`는 제외.
- 테스트: `.venv/bin/pytest -q` (루트에서 `make test`). 바꾸기 전과 후에 돌리고, 결과 줄(`N passed`)을 그대로 적는다.
  - `tests/domain/`: 도메인 단위 테스트(DB 없음).
  - `tests/app/`: `create_app(Settings(data_dir=임시), runner=FakeRunner())`로 앱 전체를 임시 SQLite에서 돌리는 시나리오 테스트. 유스케이스와 컨텍스트 간 반응을 실제 배선 그대로 시험한다.
  - `tests/adapters/`: 인프라 어댑터를 실제로 돌린다. `ClaudeCliRunner`는 `tests/fake_claude.py`(가짜 `claude` 실행 파일, `FAKE_CLAUDE_SCENARIO`로 성공·오류 결과·비정상 종료·세션 없음·느린 작업 선택, `FAKE_CLAUDE_RECORD`로 받은 argv·stdin·cwd·env 기록)를 subprocess로 실행한다. 마이그레이션(새 DB, 기존 행 기본값, 중간 실패 시 전체 되돌리기, Alembic 전 DB 스탬프, downgrade·upgrade, check), 폴더 탐색도 여기서 시험한다. 🐙 `GitHubCliTracker`는 `tests/fake_gh.py`(`FAKE_GH_SCENARIO`, `FAKE_GH_RECORD`)와 실제 로컬 git으로 시험한다.
  - stream-json 해석(`claude_cli.py`)을 바꾸면 `fake_claude.py`에 그 모양의 메시지를 더하고 테스트를 같이 고친다. 마이그레이션을 더하면 `test_migrations.py`의 head 리비전과 기본값 테스트를 갱신한다.
  - 스킬 다운로드: `make_app`은 늘 `tests/fakes.py`의 `FakeFetcher`(주소 → `Archive`)를 쓴다. 다운로더(`skill/infrastructure/fetcher.py`) 테스트는 `httpx.MockTransport`와 가짜 resolver로 하고 실제 인터넷에 나가지 않는다. 비동기 테스트는 `pytest.mark.anyio` + `anyio_backend` 픽스처.
  - `tests/fakes.py`의 `FakeRunner`가 claude를 대신한다(`hold=True`로 붙잡아 취소·대기열 시험, `lost_sessions`, `outcome`으로 결과 지정). 붙잡은 실행을 풀 때는 `api.release()`(앱의 이벤트 루프에서 실행)를 쓴다.
  - `tests/conftest.py`는 import 전에 `AUTOCO_DATA_DIR`를 임시 폴더로, `AUTOCO_CLAUDE_BIN`을 없는 경로로, `AUTOCO_CLAUDE_HOME`을 없는 폴더로, `AUTOCO_GH_BIN`을 없는 경로로 바꾼다. `make_app`은 늘 `tests/fakes.py`의 `FakeTracker`를 쓴다(`tracker` 픽스처: 저장소 `o/r`, `put()`으로 이슈, `down`·`fail_on`으로 실패). 테스트가 실제 `data/`, 실제 claude, 실제 `~/.claude`에 닿지 않게 하기 위해서다. `make_app`은 스킬을 가져올 `~/.claude` 대신 `tmp_path/"claude-home"`을 쓴다.
  - 새 기능은 도메인 규칙은 `tests/domain/`, 흐름은 `tests/app/`에 테스트를 같이 넣는다. 기다릴 때는 `api.wait(...)`/`wait_until(...)`을 쓰고 고정 `sleep`을 쓰지 않는다.

## 바운디드 컨텍스트

| 컨텍스트 | 애그리거트 루트 | 주요 규칙 |
|---|---|---|
| `office` | `Office` | 작업 폴더는 존재하는 절대 경로. 일하는 직원이 있으면 닫을 수 없음. 🏢 본부는 하나에만(`division_id`), 팀 소개(`blurb`)는 한 줄 100자 |
| `office` | `Division` | 🏢 본부(최대 10개): 이름(한 줄 20자)·이모지·본부장 팀(`head_office_id`, 소속 팀 중에서만, 그 팀의 👑 팀장이 본부 일). 소속은 사무실 쪽에 둔다. 본부를 지우면 사무실은 소속만 빠지고(한 트랜잭션), 본부장 팀이 빠지거나 닫히면 본부장은 비운다. 설계: `docs/specs/2026-12-19-division.md` |
| `staff` | `Employee` | 책상은 사무실당 최대 8개(`MAX_DESKS`). 일하는 중에는 내보낼 수 없음. "항상 허용" 규칙(`allowed_tools`)은 1,000개까지(안전선일 뿐: 가득 차도 이번 요청은 허용하고 못 기억한 까닭을 `note`로 알림). 👑 팀장(`is_lead`)은 사무실당 한 명(`AppointLead`가 기존 팀장을 내림). 직무 이름은 한 줄 20자·따옴표 없음(바꿀 때만 검사), 직무 이모지(`role_emoji`)는 채용 때 복사 |
| `staff` | `RoleCard` | 📇 내 직무(최대 30개). 기본 직무 6개는 코드 상수 `BUILTIN_ROLES`(DB에 없음, 고칠 수 없음)이고 내 직무와 이름이 겹칠 수 없음(대소문자·NFC 무시). 추천 스킬은 사용 중인 것만 새로 넣음, 스킬을 지우면 카드에서도 뗌. 직원은 카드를 참조하지 않고 내용을 복사함. 설계: `docs/specs/2026-12-19-custom-roles.md` |
| `work` | `Task` (자식 엔티티 `TaskEvent`) | 상태 전이 `queued→running→done/failed/cancelled`. 한 직원은 한 번에 한 업무. 📥 보고함(`ListReports`)은 팀장 최종 보고(`REPORT_KINDS`)의 완료·실패만 |
| `skill` | `Skill` | 앱 전용 스킬 보관함. 들여오면 `pending`(검토 대기)이고 `approve` 전에는 쓸 수 없음. 파일은 `<data>/skills/<id>/<해시>/`의 읽기 전용 복사본. SKILL.md 머리말은 `name`·`description`만 남김. 이 컴퓨터에서 가져올 때는 `~/.claude/skills`와 `installed_plugins.json`의 `installPath`(plugins 폴더 안)만 보고, 화면은 키로만 고름. 버전을 바꾸는 일(새 버전 확인·받아들이기·버리기·지우기)은 스킬마다 `SkillLocks`로 하나씩. 직원에는 사용 중인 스킬만 최대 8개(`Employee.skills`), 스킬을 지우면 직원에게서도 뗌 |
| `work` | `Issue` (자식 엔티티 `MeetingNote`) | `open→meeting→planned→in_progress→reporting→review→done`, 언제든 `closed`, 회의·보고 실패는 `failed`(다시 회의 가능). 업무 계획(`Plan`)은 에이전트 출력이라 `Plan.parse`로 검증하고 사용자가 확인한 뒤에만 실행(✏️ 저장·▶ 진행은 사용자가 본 계획의 `plan.key`를 받아 그사이 바뀐 계획이면 409). 이슈를 닫으면 그 이슈의 업무(`Task.issue_id`)를 취소. 설계: `docs/specs/2026-12-19-issue-meeting.md`. 🐙 `Issue.import_github`로 가져온 이슈는 `github`(`GitHubLink`: 소문자 `owner/name`·번호, 주소는 우리가 만듦)를 가진다. 사무실마다 같은 GitHub 이슈는 한 번(유일 인덱스 `ix_issue_github`). 다시 가져오기는 `open`일 때만 제목·설명을 바꾸고 그 뒤엔 상태만. 설계: `docs/specs/2026-12-19-github-issues.md` |
| `work` | `DivisionIssue` (자식 엔티티 `DivisionNote`) | 🏢 본부 이슈: `open→meeting→split_ready→running→collecting→review→done`, 언제든 `closed`, 회의·보고 실패는 `failed`(`failed_in`: 다시 회의 / 다시 모으기). 참여 팀 1~4. 나누기 안(`Split`)은 에이전트 출력이라 `Split.parse`로 검증(참여 팀만, 팀마다 몫 하나, 앞선 몫만 `after`), ✏️·▶ 나누기는 `split_key`가 같을 때만(409). 몫은 보통 `Issue`(`parent_id`·`part_index`)로 만들고 `part_issues`에 기록한다(자기 기록에 있는 것만 자기 팀 이슈로 봄). 몫 상태(`part_states`)는 팀 이슈에서 계산: 앞 몫 팀 이슈가 모두 **done**이어야 READY(review로는 안 됨), 앞 몫이 닫히거나 건너뛰어지면 BLOCKED(▶ 그래도 시작·건너뛰기). 앞 팀 보고는 `Issue.handoff`로 넘겨 `meeting_brief`의 `<result kind="earlier team report">` 블록으로만 프롬프트에 들어간다. 본부 회의·보고 차례(`division_*`, `Task.division_issue_id`)는 모두 말만(도구·세션 없음). 팀 이슈가 움직이면(`IssueChanged`) `AdvanceDivision`이 다음 몫을 시작한다(main.py에서 연결). 본부를 지우면(`DivisionRemoved`) 본부 이슈를 지우고 팀 이슈는 떼어 보통 이슈로 둔다(`detach_parts`, id는 AUTOINCREMENT로 다시 쓰지 않음). 설계: `docs/specs/2026-12-19-division.md` |
| `work` | `Workflow` | 🧩 저장된 그림: 노드(직원·사용자 지시·✋ 확인·위치) 1~8개와 화살표 0~16개, 고리 금지(↩ 다시 화살표만 예외), 빈칸 `{이름}` 5개까지. 🔀 화살표(`Edge`)는 조건 `when`(한 줄 60자)·`otherwise`(그 밖에)·`again`(↩ 다시)을 가질 수 있다(`check_conditions`): 조건 화살표가 나가는 노드는 갈림길이라 나가는 화살표가 모두 조건이거나 하나만 그 밖에, 갈림길마다 4개, 조건 화살표는 전체 8개까지, ↩ 다시는 조건이 있고 앞 단계(조상)로만, ↩을 뺀 그림은 한쪽으로 흐른다. `topological`·`parents`·`joined`는 ↩ 화살표를 보지 않는다. 결과물 모양 `result_format`은 `plain`·`blog`·`youtube`(저장 본문에서 빼면 그대로). 미완성도 저장(직원 없음·빈 지시), 실행은 `problems()`가 비어야. 고치기는 `version`이 같을 때만(409). 직원이 나가면 그 노드는 `employee_id=None`. 🔑 단계 허락 `Node.grants`(`domain/grants.py`): 앱이 정한 묶음 키(`@git-look`·`@git-save`·`@mkdir`)나 승인 카드가 만드는 규칙(`bash_rule`·`webfetch_rule`을 다시 돌려 같은 값, `WebSearch`)만, 단계마다 1,000개. 저장 본문에서 빠지면 같은 id 단계의 것을 그대로, 담당 직원이 바뀌면(그대로 보낸 것은, 순서와 상관없이 같은 집합이면) 비움, 직원이 나가도 비움. 바꾸면 🤖는 확인 후 올리기로. 꾸러미·✨·💬 초안은 넣지 못함. 설계: `docs/specs/2026-12-22-step-grants.md` 설계: `docs/specs/2026-12-19-workflow.md` 🙋 노드의 `choose`(끝나면 내가 고르기)는 늘 `confirm`과 함께이고, 보내지 않으면 저장된 값을 지킨다. ✨·💬 초안과 꾸러미는 넣지 못한다 |
| `work` | `WorkflowRun` | 한 번의 실행: 그림을 복사(빈칸 채움, 채운 지시 8000자까지). 노드 `pending→running→(waiting→)done`, `failed`, `skipped`(그만함). 앞 노드가 모두 `done`(또는 `passed`)이면 시작. 🔀 갈림길 노드는 일이 끝나면(✋이면 넘긴 뒤) `choosing`(앱이 고르는 중, 실행 `running`) → 고르지 못하면 `pick`(사용자가 고름, 실행 `waiting`) → `choose`로 길 하나: 앞으로 가는 길이면 고르지 않은 길로만 닿는 노드는 `passed`(안 감, `_pass_by`가 상태에서 다시 계산), ↩ 다시면 `rounds["a>b"]+1`과 도착 노드부터 갈림길까지(`between`) `pending`. 고를 수 있는 길(`paths`)은 조건 화살표와 남은 ↩(화살표마다 `MAX_ROUNDS`=2, 실행 전체 노드 수 × 3번). 조건 길이 남지 않으면 그 밖에 길(없으면 그냥 다음)로 앱이 바로 간다. 고른 기록은 `choices`(`node·source·target·again·when·otherwise·by·reason·at`). 앱의 고르기는 `ChoosePaths`(RunChanged에 연결, 배경 작업, (실행·노드·몇 번째) 한 번씩, `AskOnce` 60초, 실패·이상한 답·0인데 그 밖에 없음 → `pick`), 서버가 다시 켜지면 `choosing`은 `pick`이 된다. 직접 고르기는 `PickPath`(`POST /api/runs/{id}/paths/{node}`). 노드가 실패하면 새 노드는 시작하지 않고 일하던 것이 끝나면 실행 `failed`(실패한 노드만 다시). 상태는 노드에서 계산(`_settle`). 저장은 `version` 조건부 UPDATE 한 번. 노드 업무(`Task.run_id/node_id`)는 직원이 나가도 남고 사무실을 닫으면 지운다. ⏰ 예약으로 시작한 실행은 `schedule_id`를 가진다 🎁 결과물 보관함(`ListResults`, `GET /offices/{id}/results`)은 `done` 실행의 `result_node()` 마지막 결과에서 `result_title`로 제목을 볼 때마다 읽는다(저장하지 않음, 에이전트 출력이라 글자로만) 🙋 `choose` 노드의 `hand_off`에는 `Pick`이 있어야 한다: `{choice, task_id}`(후보 번호, 보여 준 결과가 그대로일 때만)나 `{text}`. `picked`(열 `picks`)에 남고 그 뒤 모든 노드(`picked_before`)와 🔀 고르기 프롬프트에 `<pick>` 블록으로 간다. ↩ 다시로 돌아간 노드의 것은 지운다 🙋 다른 후보로 또 하기(`PickAgain`, `POST /runs/{id}/nodes/{node}/pick-again`, `docs/specs/2026-12-26-pick-again.md`)는 끝난 실행을 건드리지 않고 `pick_again`으로 새 실행을 만든다: 고르는 노드와 그 뒤가 아닌 끝난 노드의 마지막 업무를 `Task.taken_over`로 복사하고(비용 없음), 뒤 노드는 `pending`. `again_of`는 처음 조사한 실행. 단계 허락은 지금 레시피에도 있는 것만, 본 주소는 `FoundPages.take_over`로, 같은 레시피가 일하는 중이면 409(원래 실행의 🔁도), 🧪 무인 준비·💰 평균은 세지 않고(`list_by_workflow(whole=True)`) 🤖 자동 올리기도 하지 않는다. 그만둘 때 ✋·🙋·🔀을 기다리던 노드는 `_left_at`이 다시 묻게 한다 ⭐ `auto_pick`(🙋 노드에만): 일이 끝나면 `_Runs._pick_first`가 첫 후보로 `hand_off`(`Pick.by_app`), 후보가 없으면 그대로 `waiting`. `POST .../runs`의 `auto_pick`은 그 실행의 복사본만 바꾼다. |
| `work` | `Publication` | 📤 발행 기록(추가만): 실행 하나에 성공한 발행은 한 번(409), 같은 실행은 한 번에 하나. 레시피(`Workflow`)는 올릴 곳 `publish_to`(`PublishTarget`: `github_pr`·브랜치 빈칸)와 단계 `ready`·`confirm`·`auto`를 가진다. `confirm`·`auto`는 올릴 곳이 있어야 하고, `auto`는 `turn_auto_on`(최근 끝난 실행 5번이 모두 👍이고 올렸을 때, `auto_ready`)으로만. 실패·👎이면 `turn_auto_off`로 `confirm`과 사유(`auto_off_reason`). 지시에서 그 빈칸이 사라지면 올릴 곳도 지운다. 설계: `docs/specs/2026-12-20-publish.md` |
| `work` | `ResultEdit` | ✏️ 끝난 실행의 결과물을 사용자가 고친 글(실행마다 하나, 3만 자). 직원의 결과(`task.result`)는 그대로 두고, `PUT /api/runs/{id}/edit`의 `base`(고치기 시작한 `edited_at`)가 다르면 409, `text` null이나 원래와 같은 글이면 지운다. `RunDetail.edited`와 🎁 보관함 제목만 쓰고 **프롬프트·📤 올리기에는 넣지 않는다**. 설계: `docs/specs/2026-12-26-naver-draft.md` |
| `work` | `Schedule` | ⏰ 워크플로우 예약: 요일(0=월, 하나 이상)·시각(`HH:MM`, 5분 단위, 이 컴퓨터 시간)·빈칸 값, 워크플로우마다 5개까지. `next_at`(UTC)은 지금보다 뒤의 다음 시각(서머타임으로 없는 시각은 건너뜀). 켠 예약만 빈칸 값이 모두 있어야 한다. 실행기(`infrastructure/scheduler.Ticker`, `Settings.schedule_tick_s`초마다, 테스트는 0으로 끄고 `app.state.fire_schedules.tick`을 직접 부름)가 때가 된 예약을 `version` 조건부 저장으로 먼저 차지한 뒤 실행한다: 2분 넘게 늦으면 놓침(따라잡지 않음), 같은 워크플로우에 돌거나 확인을 기다리거나 멈춘 실행이 있으면 건너뜀. 워크플로우를 지우거나 사무실을 닫으면 같이 지운다 예외: 같은 예약이 시작했고 🙋 고르기만 기다리는 실행은 새 실행을 시작한 뒤 끝낸다(`give_up`) |
| `kit` | `Kit` (저장 안 함) | 🎁 꾸러미: 앱에 들어 있는 JSON(`app/kit/kits/*.json`, `read_kit`으로 모양 검사)으로 사무실·직원(권한 묶음 `access`)·레시피를 한 번에 만든다. 사무실·직원·레시피는 각 컨텍스트의 유스케이스(`OpenOffice`·`HireEmployee`·`CreateWorkflow`)로만 만들어 같은 검사를 다시 거친다. 폴더는 `Settings.work_root`(기본 `~/auco-company`, 테스트는 `<data>/offices`) 아래 이름 폴더, 이미 쓰이거나 비어 있지 않으면 `-2`…. `own_folder` 꾸러미는 사용자가 폴더를 고른다. 중간에 실패하면 사무실을 닫고 이번에 만든 빈 폴더를 지운다. 한 번에 하나(잠금). ✨ 말로 만들기: `DraftKit`이 `AskOnce`(도구 없음)로 꾸러미 초안을 받아 `kit_draft.read`로 검사(권한 묶음 세 개·haiku/sonnet만, 이상한 것은 빼고 쓸 게 없으면 503)하고 미리 보기로만 돌려준다. 사용자가 고친 꾸러미 문서는 `POST /api/kits/install`로 `read_kit`부터 같은 길을 거친다. 설계: `docs/specs/2026-12-20-my-work.md`, `docs/specs/2026-12-20-kit-draft.md` |
| `work` | `ApprovalRequest` | `pending→approved/denied/expired/cancelled`, 결정은 한 번(저장소 `close()`가 조건부 UPDATE). 업무가 끝나면 cancelled, 재시작하면 expired, 앱 종료 시 기다리던 요청을 모두 닫음. 위험한 명령은 "항상 허용" 불가(`is_risky`). 🔑 레시피 단계 업무의 요청은 `run_id`·`node_id`·`step_name`("3. 토리")을 가진다. 그 단계의 허락(실행 복사본의 `grants`: 정확한 규칙은 같은 규칙, 읽기 묶음 🌐`@web-found`·🏛️`@web-gov`·📂`@look-files`는 `LookAt`이 준 `grants.Look`(이번 실행에서 본 주소인지 — `found_pages`: WebSearch 구조화 결과(보조 일꾼의 검색은 `search_hook.py` 훅으로)·빈칸·허용한 주소, 폴더 안인지 — `RealFolderGuard`)이 있을 때만, 나머지 묶음은 `grants.fits`의 엄격한 문법 — shlex로 나눈 한 명령, `;&|<>`$\!` 없음, 정해진 옵션·폴더 안 상대 경로만)에 들면 묻지 않고 허용. `remember_all`(읽기 묶음만, `grants.FOR_ALL_STEPS`)은 자리가 있는 모든 단계에 더한다. 카드는 단추에 적힌 `grant`를 함께 보내고, 안 맞으면 400. `remember_step`은 허용 + 저장된 레시피 단계(담당이 같을 때만)와 진행 중 실행 복사본에 `step_grant`(묶음이 맞으면 묶음, 아니면 규칙)를 더함. 단계 허락은 레시피 업무(`WORKFLOW`)에만, `plan`·`bypassPermissions` 직원에게는 넘기지 않음. 🧪 `CheckReadiness`(`application/step_grants.py`)는 레시피의 최근 끝난 실행 3번의 요청을 지금 레시피의 단계별로 모아 지금도 물을지(`covered`) 계산 |

## 폴더 구조

```
app/
├─ <context>/                  office | staff | work | skill | kit
│  ├─ domain/                  엔티티, 값 객체, 도메인 서비스, 도메인 이벤트, 저장소·포트 인터페이스(Protocol)
│  ├─ application/             유스케이스(HireEmployee, AssignTask, CancelTask …), 커맨드/결과 DTO
│  ├─ infrastructure/          SQLModel 테이블과 저장소 구현, claude CLI 어댑터, WebSocket 발행
│  └─ interface/               FastAPI 라우터, 요청/응답 스키마, 도메인 오류를 HTTP로 변환
├─ shared/                     공용 커널: domain.py(오류·DomainEvent·utcnow·iso), events.py(EventBus),
│                              infrastructure/(Database, WebSocket Hub), interface/(오류→HTTP, /ws)
├─ settings.py                 Settings(data_dir, claude_bin, cors_regex). 환경 변수는 Settings.from_env()에서만 읽는다
├─ main.py                     조립 지점: create_app(settings)가 객체 생성, 컨텍스트 간 반응 연결, 라우터 등록, lifespan.
│                              uvicorn용 `app = create_app()`은 환경 변수로 만든다
├─ tables.py                   모든 컨텍스트의 테이블 등록 (Alembic용, main.py처럼 전 컨텍스트를 알아도 됨)
└─ migrate.py                  시작 시 Alembic upgrade
migrations/                    Alembic env.py와 versions/000N_*.py
```

의존 방향은 `interface → application → domain ← infrastructure`다. 화살표를 거꾸로 import하지 않는다.

## DDD 규칙

- **domain은 순수 Python이다.** `fastapi`, `sqlmodel`/`sqlalchemy`, `asyncio.subprocess`, `os.environ`을 import하지 않는다. 바깥 세계가 필요하면 domain에 Protocol(포트)을 두고 infrastructure가 구현한다. 예: `AgentRunner` 포트 → `ClaudeCliRunner` 어댑터.
- **불변식은 애그리거트 메서드 안에서 지킨다.** `task.start()`, `task.complete(result, cost)`, `task.cancel()`, `employee.move_to_desk(...)`처럼 호출하고, 바깥에서 `task.status = "done"`처럼 필드를 직접 바꾸지 않는다. 잘못된 전이는 도메인 오류를 던진다.
- **값 객체**는 `@dataclass(frozen=True)`로 만들고 생성할 때 검증한다. 예: `WorkDir`, `PermissionMode`, `AvatarLook`.
- **애그리거트끼리는 ID로만 참조한다.** 한 트랜잭션에서는 애그리거트 하나만 바꾼다. 다른 애그리거트에 미치는 효과는 도메인 이벤트로 처리한다. 예: `TaskStarted` → 직원 상태 `working`, `TaskFinished` → `idle`/`error`.
- **저장소는 도메인 엔티티를 주고받는다.** SQLModel 행과 도메인 엔티티 사이의 변환은 infrastructure 안에서 한다. 세션 밖으로 ORM 객체를 내보내지 않는다(만료 객체 때문에 `DetachedInstanceError`가 났던 버그 예방).
- **application 유스케이스**가 트랜잭션 경계다. 유스케이스 하나가 클래스 또는 함수 하나이고, 이름은 동사로 짓는다. 라우터는 유스케이스를 호출하고 결과를 응답 스키마로 바꾸는 일만 한다.
- **도메인 오류**는 `shared`의 기반 클래스를 상속한다. HTTP 상태와 한국어 메시지로 바꾸는 일은 interface 층에서 한 곳에 모아 한다.
- 다른 컨텍스트의 기능이 필요하면 자기 domain에 포트를 두고(예: work의 `MemberDirectory`), 자기 infrastructure의 어댑터가 상대 컨텍스트의 **application** 유스케이스를 호출해 구현한다(예: `MemberDirectoryAdapter` → `staff.GetEmployee`). 다른 컨텍스트의 domain·infrastructure·interface를 import하지 않는다.
- 컨텍스트 간 반응(OfficeClosed → 직원 해산 → 업무 삭제, TaskStarted/Finished → 직원 상태, AgentSessionSeen → 세션 기억)은 **main.py에서만** 이벤트 버스에 연결한다. 컨텍스트끼리 서로의 이벤트를 직접 구독하지 않는다.
- 실시간 전송은 각 컨텍스트의 `infrastructure/live.py`가 자기 도메인 이벤트를 받아 hub로 보낸다.
- **모듈 전역 상태를 두지 않는다.** DB(`Database`), `Hub`, `EventBus`, 큐, 러너는 `create_app` 안에서 만들어 생성자로 넘긴다. 환경 변수는 `Settings.from_env()` 밖에서 읽지 않는다. 테스트가 앱을 여러 개 만들어 서로 격리하기 위해서다.
- 테스트: domain은 DB 없이 단위 테스트한다. application은 `create_app`에 가짜 `AgentRunner`를 넣고 임시 SQLite로 테스트한다. 실제 claude CLI는 부르지 않는다.

## 런타임 규칙 (claude CLI · 실시간)

- claude 호출: `claude -p --output-format stream-json --verbose --model --permission-mode --append-system-prompt [--resume]`
  - 레시피 단계(`AgentRequest.note_searches`)는 `--include-hook-events --settings`로 우리 훅 하나(`work/infrastructure/search_hook.py`, 명령은 고정)를 더해 보조 일꾼의 검색이 찾은 주소를 받는다. 검색 결과의 글("Links: …")에서는 주소를 읽지 않는다.
  - 프롬프트는 stdin으로 넘기고, `cwd`는 사무실 폴더다.
  - 승인: `bypassPermissions`가 아니면 업무마다 일회용 토큰(`RunTokens`)을 발급해 `--mcp-config <0600 임시 파일> --permission-prompt-tool mcp__<실행마다 무작위 서버 이름>__approve`를 붙이고, 실행이 끝나면 파일을 지우고 토큰을 폐기한다. 토큰은 argv·로그에 넣지 않는다. `MCP_TOOL_TIMEOUT`과 MCP 설정의 서버별 `"timeout"`은 우리 만료보다 길게(서버별 값이 없으면 claude가 말 없는 호출을 약 5분 만에 끊는다). 아직 대기 중인 요청과 같은 것이 다시 오면 새로 만들지 않고 그 요청을 함께 기다린다. "항상 허용" 규칙은 `--allowedTools`로 넘긴다.
  - 회의 차례(`TaskKind.is_talk`: `meeting_open`·`meeting_opinion`·`meeting_close`)는 `--tools "" --strict-mcp-config --no-session-persistence --setting-sources ""`로 말만 하게 돌린다(설정 파일의 hooks도 안 돎). 직원의 업무 세션을 잇지도 바꾸지도 않고, 승인 토큰·항상 허용도 넘기지 않는다. 팀장 차례는 `--json-schema`로 구조화 답을 받는다(결과의 `structured_output`을 JSON 글로 넘김, `StructuredOutput` 도구 호출은 일지에 안 남김).
  - 한 에이전트의 출력(회의록·업무 결과)을 다른 에이전트의 프롬프트에 넣는 곳은 `work/domain/meeting_brief.py`뿐이다. `block()`(`shared/prompt_blocks.py`)으로 자르고 제어·서식 문자를 지우고 `<`·`>`를 모두 바꾼 데이터 블록으로만 넣는다. 남이 쓴 스킬 설명도 프롬프트에 넣을 때는 같은 블록으로만 넣는다.
  - ✨ 직무 카드 초안(`POST /api/roles/draft`): work의 `AskOnce`(`work/application/ask_once.py`)로 `talk_only`·`json_schema` 실행 한 번. 빈 임시 폴더(사무실 폴더 아님), 실행 id는 음수, 90초 제한, 한 번에 하나(`DraftRole` 잠금, 겹치면 409), 브라우저가 끊기면 0.1초 안에 알아채 실행을 취소한다(`shared/interface/http.unless_disconnected`). 답은 `role_draft.read()`로 카드 규칙대로 검사하고 넘긴 slug만 받으며 저장하지 않는다. 실패는 `Unavailable`(503). 업무·일지를 만들지 않는다.
  - ✨ 레시피 초안·💬 말로 고치기(`POST /api/offices/{id}/workflows/draft`, `{goal, answers, long_material}` 또는 `{ask, current}`; 🙋 그 전에 `…/draft/questions`가 물을 것 많아야 3개, 못 만들면 앱의 기본 질문. 새 초안에만 `shared/recipe_tips`가 붙고 💬에는 안 붙음): 직무 초안과 같은 방식(따로 만든 `AskOnce`(120초)와 `DraftWorkflow` 잠금, 둘은 동시에 돌 수 있음). 초안은 이름·한 줄 설명·단계·빈칸 안내·결과물 단계까지 채우고, 발행 설정은 넣지 않는다. 고치기는 편집기의 지금 레시피를 저장 때처럼 먼저 검사(못 하면 400)한 뒤 `<recipe>` 데이터 블록으로 넣고, 답에서 남은 단계는 원래 id를, 새 단계는 쓰인 적 없는 id를 받는다(단계·화살표가 그대로면 위치도 유지). 프롬프트에는 목표 한 줄과 그 사무실 직원의 이름·직무·업무 스타일 앞부분만 데이터 블록으로 넣는다(사무실 폴더·업무 결과는 넣지 않음). 답은 `work/domain/workflow_draft.read()`로 검사한다: 넘긴 직원만(아니면 그 노드를 빼고 앞뒤 화살표를 이음), 노드 8·화살표 16, 고리·빈칸 초과는 실패, 제어 문자 제거, 깊이별 자동 배치, `check_picture`로 다시 검사. 저장하지 않는다(저장은 `CreateWorkflow`가 다시 검사).
  - 업무 스타일·기본 업무(직원·직무 카드)는 저장할 때 보이지 않는 제어·서식 문자를 지운다(`visible_text`). 화면에서 검토한 글과 claude가 받는 글이 같아야 한다.
  - 🧩 워크플로우 노드(`TaskKind.WORKFLOW`)는 보통 업무(도구·권한·승인 그대로)지만 앞 노드 결과를 읽으므로 업무 세션을 잇지도 남기지도 않고, 시스템 프롬프트에 `WORKFLOW_NOTE`(블록은 데이터)와, 묻는 직원(`plan`·`bypassPermissions` 아님)이면 🧹 `grants.ONE_AT_A_TIME`(명령은 하나씩, 파일은 Write·Edit로)을 붙인다. 🔑 `--allowedTools`는 직원 "항상 허용" + 실행 복사본 그 단계 `grants` 중 정확한 규칙만(`step_rules` → `grants.cli_rules`). 묶음은 claude 규칙으로 넘기지 않는다(앞부분 규칙은 `git diff --output=…`·`git add -f` 같은 위험한 옵션까지 claude가 스스로 허용하므로): 묶음의 명령은 승인 도구까지 오고 앱이 묶음 문법(`grants.fits`)에 맞을 때만 바로 허용한다. 합치기 노드는 앞 노드마다 결과 블록 하나(합쳐 4000자, 끝부분 유지). 다음 노드는 `AdvanceRun`이 `TaskChanged`에 반응해 만든다(노드의 마지막 시도만, 멈춘 실행은 무시). 실행을 `running`으로 먼저 저장하고 업무를 더한다(그사이 꺼지면 재시작 때 "업무 없음" → 실패). 재시작 때 `after_restart`는 `RecoverWork` 뒤에: 끝나 있던 노드는 이어 넘기고, 업무가 없는 노드는 실패, 시작 못 한 실행은 시작한다.
  - 팀장 보고(`report`)는 업무 세션을 잇지도 남기지도 않고 `Bash`·`Edit`·`Write`·`NotebookEdit`를 막는다(`TaskKind.keeps_session`, `REPORT_DENIED`). 이슈 끝과 🧩 워크플로우 실행 끝(`done`, 팀장이 있을 때만, `node_id` 없이 `run_id`만)에 만들고, 양식은 `meeting_brief.report_format` 하나(평문, 첫 줄 상태 단어는 서버가 정함). 설계: `docs/specs/2026-12-19-final-report.md`
  - 직원이 나가도 이슈 업무 기록은 남는다(대기 중이던 것은 취소). 이슈 업무는 사무실을 닫을 때 지운다.
  - 이슈 단계는 DB 쓰기를 모두 마친 뒤에 알림을 보낸다(`_Changes`를 모아 `_announce`). 사이에 await를 넣지 않는다.
  - `/mcp`(`work/interface/mcp.py`)는 유효한 실행 토큰이 없으면 401. 승인을 묻는 업무는 토큰으로만 정하고 에이전트가 보낸 값으로 정하지 않는다. 도구는 `structured_output=False`(claude가 structuredContent를 거부). MCP 세션 매니저는 앱 lifespan 안에서 돈다.
  - 🧰 스킬: 실행 직전 `PrepareSkills`가 보관함 파일을 **한 번 읽어 해시하고, 맞으면 그 바이트를 그대로** 넘긴다(`SkillStore.load` → `SkillMount.files`). 바뀐 것·꺼 둔 것은 빼고 일지에 남긴다. 확인한 뒤 디스크에서 다시 복사하지 않는다(그 사이 바꿔치기·링크 틈). 러너는 실행마다 await 전에 0700 임시 폴더를 만들고 `fill_skill_plugin`으로 `.claude-plugin/plugin.json`과 `skills/<slug>/`를 직접 만든 폴더·읽기 전용 파일(0400, 실행 파일 0500)로만 써서 `--plugin-dir`로 주고, `finally`에서 지운다(취소되면 쓰는 스레드를 기다린 뒤). 그 폴더에 hooks·MCP·commands를 넣지 않는다(플러그인 폴더의 hooks는 실제로 돈다). 회의 차례(`talk_only`)에는 붙이지 않는다. 일지의 `Skill` 호출은 준 slug만 이름으로 남긴다.
  - 🐙 GitHub(`IssueTracker` 포트 → `work/infrastructure/github_cli.py`): 사용자의 `gh` 로그인을 쓴다. 쓰기는 `comment`(팀장 보고, `PostGitHubReport`)·`close`(앱에서 done/closed인 이슈만, `CloseGitHubIssue`)·📤 `open_pull_request`(`PullRequests` 포트, `PublishRun`) 셋뿐이고 라우트(`/github/comment`, `/github/close`, `POST /runs/{id}/publish`)에서 부른다. 이벤트 반응에서 쓰는 곳은 🤖 자동 올리기(`ReactToRuns`, 레시피가 `auto`일 때 실행 끝에 한 번, 백그라운드) 하나뿐이고 재시도·가져오기에서는 쓰지 않는다. 📤 PR: 브랜치는 `auco/`+빈칸 값(`branch_of`, 영문 소문자·숫자·-)만, `git push origin refs/heads/b:refs/heads/b`(강제 없음, `GIT_TERMINAL_PROMPT=0`), 기본 브랜치는 `gh repo view --json defaultBranchRef`, PR은 `gh api repos/<repo>/pulls --method POST --input -`로 JSON을 stdin에. 주소는 그 저장소의 `/pull/N`일 때만 저장(`pr_url`), 늦으면 `PublishUnsure`(unsure로 기록). 시도마다 `publication`에 기록한다. 댓글 본문은 `--body-file -`로 stdin(argv 금지), `comment_body`로 정리·65,000자. 저장하는 댓글 주소는 그 이슈의 `#issuecomment-N`일 때만(`comment_url`). 같은 이슈의 쓰기는 한 번에 하나(`OneWrite`, 겹치면 409). 쓰기는 60초 기다리고 넘으면 "이미 반영됐을 수 있어요"(`MAYBE_WRITTEN`). 셸 없이 argv만, 저장소는 사무실 폴더의 `git remote get-url origin`(github.com만, https 주소의 `토큰@`은 건너뛰고 `owner/name`만 읽음, `repo_of_remote`) 또는 저장된 링크로만 정하고 요청 값으로 정하지 않는다. 검색어는 한 줄로 정리하고 `repo:`·`org:`·`user:`·`owner:`를 뺀다. `GH_HOST=github.com`·프롬프트 끄기로 실행하고, 20초 넘으면 끝낸다(`finally`에서 kill). gh의 오류 글은 보이거나 남기지 않고 한국어 사유로 바꾼다. 답은 모양을 검사하고 길이를 자른다. 가져오기는 고른 번호를 GitHub에서 다시 읽어 만들고, 번호 하나의 실패는 그 번호만 건너뛴다.
  - 부모가 Claude Code 안에서 떠 있을 때를 대비해 `CLAUDECODE` 등 env를 지운다(`work/infrastructure/claude_cli.py`의 `_STRIP_ENV`).
  - stream-json 원문 해석은 이 파일 안에서만 한다. 밖으로는 `AgentOutput`/`AgentOutcome`만 나간다.
  - 에이전트 출력은 모양을 믿지 않는다. 예상과 다른 메시지·블록은 건너뛴다(`_blocks`). 읽다가 오류가 나거나 취소되면 `finally`에서 claude 프로세스를 반드시 끝낸다(고아 프로세스 금지).
- 직원마다 `asyncio.Queue` 하나와 워커 하나를 둔다(`work/infrastructure/queue.py`). 업무 하나의 실패가 워커를 죽이지 않도록 `RunTask`가 예외를 삼키고 업무를 실패 처리한다.
- 시작 순서: `RecoverWork`(실행 중이던 업무 실패 처리, 대기 업무 재등록) 다음에 `ResetStaffAfterRestart`. 순서를 바꾸면 복구가 직원을 오류 상태로 만든다.
- stream-json 이벤트는 `TaskEvent`(text/tool/tool_result/result/error/system)로 짧게 요약해 저장한다. 원문 JSON 전체를 DB나 WebSocket으로 보내지 않는다.
- WebSocket 메시지 형식(`employee`, `employee_removed`, `role`, `role_removed`, `task`, `task_event`, `approval`, `issue`, `meeting_note`, `division_issue`, `division_note`, `workflow`, `workflow_removed`, `run`, `schedule`, `schedule_removed`, `publication`, `skill`, `skill_removed`)을 바꾸면 프론트 타입도 같이 고친다. 응답 스키마 필드도 마찬가지다.

## DB 규칙 (SQLite + Alembic)

- 스키마는 **마이그레이션으로만** 바꾼다. `create_all`이나 손으로 쓴 SQL로 테이블을 만들거나 고치지 않는다.
- 이미 머지된 마이그레이션 파일은 고치지 않는다. 바꿀 것이 있으면 새 리비전을 더한다.
- 리비전 ID는 `0001`, `0002` … 순서 번호다. 브랜치에서 만든 뒤 머지 전에 main의 최신 번호를 다시 확인한다. 번호가 겹치거나 `alembic heads`가 둘 이상이면 내 리비전 번호와 `down_revision`을 고친다.
- SQLite는 ALTER가 제한적이라 `render_as_batch=True`로 생성된다(batch 모드). autogenerate가 놓치는 것(이름 바꾸기, 데이터 옮기기, 서버 기본값)은 손으로 쓴다. NOT NULL 컬럼을 더할 때는 기존 행을 위한 `server_default`를 준다.
- 마이그레이션 파일은 그 시점의 스키마만 다룬다. 앱 코드(도메인·저장소)를 import하지 않는다. 데이터 이전이 필요하면 `op.execute`나 `sa.table`로 쓴다.
- 새 마이그레이션은 `upgrade` → `downgrade base` → `upgrade head` → `alembic check` 순서로 임시 DB에서 확인한다. 실제 `data/` DB로 시험하지 않는다.
- 마이그레이션 실행은 **전부 되거나 전부 안 된다.** 파이썬 sqlite3는 CREATE/ALTER를 혼자 커밋하므로, 마이그레이션 전용 엔진(`app/migrate.py`의 `migration_engine`: 자동 트랜잭션 끄고 BEGIN을 직접)으로 한 트랜잭션에서 돌린다. 앱 시작과 `alembic` 명령 둘 다 이 엔진을 쓴다. 중간에 실패해도 반쯤 만든 테이블이 남지 않는다(`test_failed_migration_rolls_back_*`). 대신 실행하는 동안 DB 쓰기 잠금을 쥐므로, 앱이 떠 있는 데이터 폴더에 `alembic` 명령을 돌리지 않는다.
- Alembic 도입 전(`create_all`) DB는 시작할 때 자동으로 `0001`로 stamp된다(`app/migrate.py`의 `BASELINE`). `0001`의 내용은 바꾸지 않는다.
- `data/`와 `.venv/`는 커밋하지 않는다.
