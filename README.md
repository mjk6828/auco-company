# auco-company 🏢

AI 직원들이 **내 컴퓨터에서 진짜로 일하는** 모습을 귀여운 가상 사무실처럼 보여주는 웹앱.

- **팀 = 사무실**: 사무실 하나가 로컬 작업 폴더 하나와 연결돼요. 폴더는 경로를 붙여넣거나 앱 안의 폴더 탐색 창(📁 고르기)으로 골라요.
- **직원 = 에이전트**: 직원마다 직무·모델·권한을 정하고 업무를 지시하면, 로컬 `claude` CLI가 그 폴더에서 실제로 일해요.
- **기본 업무**: 직원마다 직무에 맞는 기본 업무(🔁)가 미리 적혀 있어요(채용·정보 수정 창에서 고칠 수 있어요). 직원 패널의 **▶ 실행**으로 한 명, 사무실 상단의 **☀️ 모두 출근**으로 쉬고 있는 직원 모두에게 시켜요. 직원마다 claude 사용량이 따로 들어요.
- 일하는 직원은 자기 책상으로 가서 타이핑하고, 쉬는 직원은 라운지를 돌아다녀요. 진행 상황은 말풍선과 업무 일지로 실시간 표시돼요.
- 실제로 일어난 일은 작은 연출로 보여요: 업무가 끝나면 문 옆 📥 보고함에 보고서를 넣고, 새 직원이 오면 동료들이 👋, 내보낸 직원은 인사하고 문으로 나가요. 승인을 오래 기다리면 문(사용자) 쪽을 봐요. 쉬는 직원끼리는 가끔 이모지로 잡담해요(장식, 글자 없음). 헤더의 🎬로 연출을 줄일 수 있어요(운영체제의 "동작 줄이기"도 따라요).

## 구조

```
auco-company/
├─ frontend/   Next.js 16 + TypeScript + Tailwind v4 (사무실 맵, 캐릭터, 패널)
└─ backend/    Python + FastAPI + SQLite (팀/직원/업무 API, claude CLI 실행, WebSocket)
```

## 준비물

- Node 22+, pnpm
- Python 3.11+
- 로그인된 [Claude Code](https://claude.com/claude-code) CLI (`claude --version`이 동작해야 해요)

## 실행

```bash
make setup   # 처음 한 번
make dev     # backend :8000 + frontend :3000
make test    # 린트 + 자동 테스트 (실제 claude를 부르지 않아요). PR마다 CI에서도 돌아요
```

포트를 바꾸려면 `make dev FRONTEND_PORT=3100 BACKEND_PORT=8001`.

## 동작 방식

업무를 지시하면 백엔드가 직원마다 하나씩 있는 대기열에 넣고 순서대로 다음을 실행해요.

```
claude -p --output-format stream-json --verbose \
  --model <직원 모델> --permission-mode <직원 권한> \
  --append-system-prompt <직무/업무 스타일> [--resume <직원의 이전 세션>] \
  [--mcp-config <임시 파일> --permission-prompt-tool mcp__<실행별 이름>__approve] \
  [--allowedTools <직원의 항상 허용 목록>]
```

- 프롬프트는 stdin으로 전달하고, 작업 폴더(cwd)는 사무실 폴더예요.
- stream-json 이벤트를 짧은 업무 일지로 요약해 SQLite(`backend/data/`)에 저장하고 WebSocket(`/ws`)으로 화면에 보내요.
- 직원은 같은 claude 세션을 이어서 써서 이전 업무 맥락을 기억해요. ‘새 대화로 시작’을 체크하면 새 세션으로 시작해요.

### 권한

| 설정 | 의미 |
|---|---|
| 파일 수정 허용 (`acceptEdits`, 기본) | 폴더 안 파일 편집은 바로 하고, 명령 실행처럼 승인이 필요한 일은 손을 들고 물어봐요 |
| 계획만 (`plan`) | 아무것도 바꾸지 않아요 |
| 하나하나 물어보기 (`default`) | 파일 읽기 말고는 모두 물어봐요 |
| 전부 허용 (`bypassPermissions`) | 묻지 않고 모두 허용. 믿을 수 있는 폴더에서만 쓰세요 |

### 승인 요청 🙋

직원이 권한이 필요한 일(예: `npm test` 실행)을 하려 하면 손을 들고 머리 위에 ❗가 떠요. 상단 **🙋 승인 대기 N** 배지나 직원을 눌러 패널 맨 위 카드에서 명령 원문을 보고 고르세요.

- **✅ 허용 / 🚫 거절**: 직원 claude가 그 답을 받고 계속 일하거나 다른 방법을 찾아요.
- **📌 허용하고 다음부터 묻지 않기**: 그 명령을 정확히 그대로만 항상 허용해요. 와일드카드·명령 연결(`&&`, `|`)·파일 삭제·인터넷 다운로드처럼 위험하거나 범위가 넓어질 수 있는 요청은 한 번씩만 허용돼요. 저장한 규칙은 ✏️ 정보 수정에서 지울 수 있어요.
- 10분 안에 답하지 않으면 자동으로 거절돼요. 업무를 취소하면 대기 중인 요청도 닫혀요.

동작 방식: 실행마다 백엔드가 일회용 토큰을 만들어 0600 임시 MCP 설정 파일에 넣고(argv에는 넣지 않음), claude가 묻는 질문을 백엔드의 `/mcp`가 받아 화면의 결정을 기다렸다가 돌려줘요. 자세한 설계는 `docs/specs/2026-12-19-approval.md`.

### 환경 변수 (backend)

| 이름 | 기본값 | |
|---|---|---|
| `AUTOCO_CLAUDE_BIN` | `claude` | claude CLI 경로 |
| `AUTOCO_DATA_DIR` | `backend/data` | SQLite 저장 위치 (스키마는 서버 시작 시 Alembic이 최신으로 맞춤) |
| `AUTOCO_CORS_REGEX` | localhost 전체 포트 | 허용할 프론트 origin |
| `AUTOCO_CLAUDE_HOME` | `~/.claude` | 🧰 스킬 보관함이 "이 컴퓨터의 스킬"을 찾는 곳(읽기만 함) |
| `AUTOCO_MCP_URL` | `http://127.0.0.1:8000/mcp` | 직원 claude가 승인을 물으러 오는 이 백엔드의 주소. `make dev`는 `BACKEND_PORT`에 맞춰 자동으로 넣는다. uvicorn을 직접 띄우면 포트에 맞게 바꾼다 |
