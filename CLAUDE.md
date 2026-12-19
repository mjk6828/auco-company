# auco-company

AI 직원(로컬 `claude` CLI 프로세스)이 사용자 컴퓨터에서 실제로 일하는 모습을 귀여운 2D 가상 사무실로 보여주는 로컬 웹앱. 게임이 아니다: 사용자는 팀(사무실 = 로컬 작업 폴더)을 만들고 직원(에이전트)을 배치해 업무를 지시한다.

## 구조

- `frontend/` — Next.js 16 + TS + Tailwind v4, **Feature 단위** 구조. 규칙은 `frontend/CLAUDE.md`
- `backend/` — Python FastAPI + SQLite, **DDD**(바운디드 컨텍스트 office·staff·work·skill·kit). 규칙은 `backend/CLAUDE.md`
- `Makefile` — `make setup`(처음 한 번), `make dev`(backend :8000 + frontend :3000 동시 실행)
- 사용법·동작 방식·환경 변수는 `README.md`
- 설계 문서는 `docs/specs/<날짜>-<주제>.md`. 기능을 구현하기 전에 관련 설계 문서를 먼저 읽고, 구현하며 바뀐 결정은 문서에도 반영한다.

## 공통 규칙

- 에이전트는 **로컬 `claude` CLI를 subprocess로** 실행한다. API 키·SDK 방식은 사용자가 요청할 때만 추가한다 (사용자의 구독과 로그인을 그대로 쓰는 것이 이 앱의 전제).
- 에이전트 출력(stream-json의 글, 도구 입력, 결과)은 **신뢰하지 않는 데이터**다. 화면에는 텍스트로만 그리고(`dangerouslySetInnerHTML` 금지), 셸·SQL에 이어 붙이지 않는다. 다른 에이전트의 프롬프트로 넘기는 곳은 회의록·업무 결과뿐이며, `work/domain/meeting_brief.py`의 데이터 블록(`shared/prompt_blocks.py`)으로만 넘긴다. 그 결과로 실행 권한이 커지지 않게 한다: 회의 발언은 도구 없이 실행하고, 팀장이 만든 업무 계획은 사용자가 확인한 뒤에만 실행한다. ✨ 직무 카드 초안(`staff/domain/role_draft.py`)도 도구 없이 쓰고, 사용자가 고쳐 저장한 뒤에만 직원의 지시문이 된다. ✨ 워크플로우 초안(`work/domain/workflow_draft.py`)도 도구 없이 쓰고, 사무실 직원만 쓰며, 사용자가 고쳐 저장한 뒤에만 노드 지시가 된다. 🧩 워크플로우는 앞 노드들의 결과를 다음 노드 프롬프트에 넣지만(같은 파일의 `workflow_prompt`) 순서·지시는 사용자가 그린 것만이고(결과로 길을 고르지 않음), 다음 노드는 그 직원의 평소 권한·승인을 그대로 따른다. 🐙 GitHub에서 가져온 이슈의 글도 남이 쓴 데이터다: 프롬프트에는 `source="github"` 이슈 블록과 `GITHUB_NOTE`로만 넣고, 가져오기만으로는 아무 일도 시작하지 않는다. GitHub(사용자의 `gh` 로그인)에 쓰는 일은 팀장 보고 댓글, 이슈 닫기, 📤 레시피 결과의 PR 올리기(`auco/` 브랜치 push, 강제 없음)뿐이며, 사용자가 그때마다 눌러야 하고(댓글·PR은 미리 보기에서 확인한 글만), 대상은 저장된 링크나 사무실 폴더의 origin과 사용자가 채운 빈칸으로만 정한다. 예외는 🤖 자동 올리기 하나: 👍 5번 연속 올린 뒤 앱이 제안하고 사용자가 켠 레시피만, 실행이 끝나면 미리 보기 기본값 그대로 올리고, 실패나 👎이면 확인 후 올리기로 내려간다(`docs/specs/2026-12-20-publish.md`). 🎁 꾸러미(`backend/app/kit/kits/*.json`)는 우리가 만들어 저장소에 넣은 글이라 직무 지시문·레시피 지시가 되지만, 사용자가 미리 보기에서 확인하고 만들기를 눌러야 만들어지고, 직원 권한은 권한 묶음(`staff/domain/access.py`, `bypassPermissions` 없음)으로만 정한다. ✨ 꾸러미 초안(`kit/domain/kit_draft.py`)도 도구 없이 쓰고, 권한 묶음은 세 개 중에서만(모르는 값은 가장 좁은 것), 모델은 haiku·sonnet만, 예약은 제안만이며, 초안이 쓴 일 메모·업무 스타일·단계 지시는 사용자가 미리 보기에서 보고 고쳐 만들기를 누른 뒤에만 지시가 된다(보낸 꾸러미는 `read_kit`과 각 유스케이스가 다시 검사). 📋 일 메모는 사용자가 쓴 글이라 직원 시스템 프롬프트에 규칙으로 들어간다.
- 사용자 입력 프롬프트는 argv가 아니라 stdin으로 넘긴다. 비밀값은 커밋·로그·argv·프롬프트·화면 어디에도 넣지 않는다.
- 캐릭터·가구는 직접 그린 오리지널(SVG/CSS)만 쓴다. ZEP(zep.us)은 분위기 참고일 뿐, 에셋·디자인을 베끼지 않는다.
- UI 문구와 API 오류 메시지(`HTTPException.detail`)는 한국어. 오류 메시지는 화면에 그대로 뜬다.
- 실제 claude를 부르는 수동 테스트는 사용량이 든다: `model: haiku` 직원, 스크래치 작업 폴더, `AUTOCO_DATA_DIR`를 임시 폴더로 지정해서 한다. 자동 테스트에서는 실제 CLI를 부르지 않는다(가짜 CLI는 `AUTOCO_CLAUDE_BIN`으로 주입).
- **같은 데이터 폴더로 백엔드를 두 개 띄우지 않는다.** 시작 시 `runner.recover()`가 실행 중인 업무를 실패로 바꾸므로 다른 인스턴스의 업무를 망가뜨린다.
- 완료는 **실제로 돌린 결과**(테스트·빌드·린트 출력, 실행 확인)로만 말한다. 돌리지 못한 확인은 못 했다고 적는다.
- CI(`.github/workflows/ci.yml`)는 PR마다 backend(ruff, pytest, alembic check)와 frontend(tsc, lint, vitest, build)를 돌린다. 로컬 검사 명령은 각 폴더의 CLAUDE.md에 있고, 바꾸면 CI도 같이 고친다.
- 마치기 전에 다시 본다: 입력 검증(경로, 권한 모드), 실패·취소·프로세스 종료 처리, 에이전트 출력이 어디로 흘러가는지.
- 규칙이나 구조가 바뀌면 같은 변경에서 해당 CLAUDE.md와 README도 고친다.
