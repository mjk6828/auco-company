# auco-company 🏢

AI 직원들이 **내 컴퓨터에서 진짜로 일하는** 모습을 귀여운 가상 사무실처럼 보여주는 웹앱.

- **팀 = 사무실**: 사무실 하나가 로컬 작업 폴더 하나와 연결돼요. 폴더는 경로를 붙여넣거나 앱 안의 폴더 탐색 창(📁 고르기)으로 골라요.
- **직원 = 에이전트**: 직원마다 직무·모델·권한을 정하고 업무를 지시하면, 로컬 `claude` CLI가 그 폴더에서 실제로 일해요.
- **기본 업무**: 직원마다 직무에 맞는 기본 업무(🔁)가 미리 적혀 있어요(채용·정보 수정 창에서 고칠 수 있어요). 직원 패널의 **▶ 실행**으로 한 명, 사무실 상단의 **☀️ 모두 출근**으로 쉬고 있는 직원 모두에게 시켜요. 직원마다 claude 사용량이 따로 들어요.
- 일하는 직원은 자기 책상으로 가서 타이핑하고, 쉬는 직원은 라운지를 돌아다녀요. 진행 상황은 말풍선과 업무 일지로 실시간 표시돼요.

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
  --append-system-prompt <직무/업무 스타일> [--resume <직원의 이전 세션>]
```

- 프롬프트는 stdin으로 전달하고, 작업 폴더(cwd)는 사무실 폴더예요.
- stream-json 이벤트를 짧은 업무 일지로 요약해 SQLite(`backend/data/`)에 저장하고 WebSocket(`/ws`)으로 화면에 보내요.
- 직원은 같은 claude 세션을 이어서 써서 이전 업무 맥락을 기억해요. ‘새 대화로 시작’을 체크하면 새 세션으로 시작해요.

### 권한

| 설정 | 의미 |
|---|---|
| 파일 수정 허용 (`acceptEdits`, 기본) | 폴더 안 파일 편집은 자동 승인, 셸 명령은 거부돼요 |
| 계획만 (`plan`) | 아무것도 바꾸지 않아요 |
| 읽기 위주 (`default`) | 승인이 필요한 도구는 거부돼요 |
| 전부 허용 (`bypassPermissions`) | 셸 명령을 포함해 모두 허용. 믿을 수 있는 폴더에서만 쓰세요 |

### 환경 변수 (backend)

| 이름 | 기본값 | |
|---|---|---|
| `AUTOCO_CLAUDE_BIN` | `claude` | claude CLI 경로 |
| `AUTOCO_DATA_DIR` | `backend/data` | SQLite 저장 위치 (스키마는 서버 시작 시 Alembic이 최신으로 맞춤) |
| `AUTOCO_CORS_REGEX` | localhost 전체 포트 | 허용할 프론트 origin |
| `AUTOCO_MCP_URL` | `http://127.0.0.1:8000/mcp` | 직원 claude가 승인을 물으러 오는 이 백엔드의 주소. `make dev`는 `BACKEND_PORT`에 맞춰 자동으로 넣는다. uvicorn을 직접 띄우면 포트에 맞게 바꾼다 |
