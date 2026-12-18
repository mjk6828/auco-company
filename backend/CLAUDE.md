# backend (FastAPI · DDD)

## 명령 (이 폴더에서)

- 설치: `python3 -m venv .venv && .venv/bin/pip install -e .`
- 실행: `.venv/bin/uvicorn app.main:app --reload --port 8000`
- 임시 데이터로 실행: `AUTOCO_DATA_DIR=<임시폴더> .venv/bin/uvicorn app.main:app --port 8000`
- 최소 확인: `.venv/bin/python -c "import app.main"`. 아직 린터와 자동 테스트가 없다. 바꾼 API는 curl로 직접 호출해 확인하고, 그렇게 확인했다고 적는다.

## 바운디드 컨텍스트

| 컨텍스트 | 애그리거트 루트 | 주요 규칙 |
|---|---|---|
| `office` | `Office` | 작업 폴더는 존재하는 절대 경로. 일하는 직원이 있으면 닫을 수 없음 |
| `staff` | `Employee` | 책상은 사무실당 최대 8개(`MAX_DESKS`). 일하는 중에는 내보낼 수 없음 |
| `work` | `Task` (자식 엔티티 `TaskEvent`) | 상태 전이 `queued→running→done/failed/cancelled`. 한 직원은 한 번에 한 업무 |

## 폴더 구조

```
app/
├─ <context>/                  office | staff | work
│  ├─ domain/                  엔티티, 값 객체, 도메인 서비스, 도메인 이벤트, 저장소·포트 인터페이스(Protocol)
│  ├─ application/             유스케이스(HireEmployee, AssignTask, CancelTask …), 커맨드/결과 DTO
│  ├─ infrastructure/          SQLModel 테이블과 저장소 구현, claude CLI 어댑터, WebSocket 발행
│  └─ interface/               FastAPI 라우터, 요청/응답 스키마, 도메인 오류를 HTTP로 변환
├─ shared/                     공용 커널: domain.py(오류·DomainEvent·utcnow·iso), events.py(EventBus),
│                              infrastructure/(db, WebSocket hub), interface/(오류→HTTP, /ws)
└─ main.py                     조립 지점(composition root): 객체 생성, 컨텍스트 간 반응 연결, 라우터 등록, lifespan
```

의존 방향은 `interface → application → domain ← infrastructure`다. 화살표를 거꾸로 import하지 않는다.

## DDD 규칙

- **domain은 순수 Python이다.** `fastapi`, `sqlmodel`/`sqlalchemy`, `asyncio.subprocess`, `os.environ`을 import하지 않는다. 바깥 세계가 필요하면 domain에 Protocol(포트)을 두고 infrastructure가 구현한다. 예: `AgentRunner` 포트 → `ClaudeCliRunner` 어댑터.
- **불변식은 애그리거트 메서드 안에서 지킨다.** `task.start()`, `task.complete(result, cost)`, `task.cancel()`, `employee.assign_desk(...)`처럼 호출하고, 바깥에서 `task.status = "done"`처럼 필드를 직접 바꾸지 않는다. 잘못된 전이는 도메인 오류를 던진다.
- **값 객체**는 `@dataclass(frozen=True)`로 만들고 생성할 때 검증한다. 예: `WorkDir`, `PermissionMode`, `ModelName`, `AvatarLook`.
- **애그리거트끼리는 ID로만 참조한다.** 한 트랜잭션에서는 애그리거트 하나만 바꾼다. 다른 애그리거트에 미치는 효과는 도메인 이벤트로 처리한다. 예: `TaskStarted` → 직원 상태 `working`, `TaskFinished` → `idle`/`error`.
- **저장소는 도메인 엔티티를 주고받는다.** SQLModel 행과 도메인 엔티티 사이의 변환은 infrastructure 안에서 한다. 세션 밖으로 ORM 객체를 내보내지 않는다(만료 객체 때문에 `DetachedInstanceError`가 났던 버그 예방).
- **application 유스케이스**가 트랜잭션 경계다. 유스케이스 하나가 클래스 또는 함수 하나이고, 이름은 동사로 짓는다. 라우터는 유스케이스를 호출하고 결과를 응답 스키마로 바꾸는 일만 한다.
- **도메인 오류**는 `shared`의 기반 클래스를 상속한다. HTTP 상태와 한국어 메시지로 바꾸는 일은 interface 층에서 한 곳에 모아 한다.
- 다른 컨텍스트의 기능이 필요하면 자기 domain에 포트를 두고(예: work의 `MemberDirectory`), 자기 infrastructure의 어댑터가 상대 컨텍스트의 **application** 유스케이스를 호출해 구현한다(예: `MemberDirectoryAdapter` → `staff.GetEmployee`). 다른 컨텍스트의 domain·infrastructure·interface를 import하지 않는다.
- 컨텍스트 간 반응(OfficeClosed → 직원 해산 → 업무 삭제, TaskStarted/Finished → 직원 상태, AgentSessionSeen → 세션 기억)은 **main.py에서만** 이벤트 버스에 연결한다. 컨텍스트끼리 서로의 이벤트를 직접 구독하지 않는다.
- 실시간 전송은 각 컨텍스트의 `infrastructure/live.py`가 자기 도메인 이벤트를 받아 hub로 보낸다.
- 테스트(도입 시): domain은 DB 없이 단위 테스트한다. application은 메모리 저장소와 가짜 `AgentRunner`로 테스트한다. 실제 claude CLI는 부르지 않는다.

## 런타임 규칙 (claude CLI · 실시간)

- claude 호출: `claude -p --output-format stream-json --verbose --model --permission-mode --append-system-prompt [--resume]`
  - 프롬프트는 stdin으로 넘기고, `cwd`는 사무실 폴더다.
  - 부모가 Claude Code 안에서 떠 있을 때를 대비해 `CLAUDECODE` 등 env를 지운다(`work/infrastructure/claude_cli.py`의 `_STRIP_ENV`).
  - stream-json 원문 해석은 이 파일 안에서만 한다. 밖으로는 `AgentOutput`/`AgentOutcome`만 나간다.
- 직원마다 `asyncio.Queue` 하나와 워커 하나를 둔다(`work/infrastructure/queue.py`). 업무 하나의 실패가 워커를 죽이지 않도록 `RunTask`가 예외를 삼키고 업무를 실패 처리한다.
- 시작 순서: `RecoverWork`(실행 중이던 업무 실패 처리, 대기 업무 재등록) 다음에 `ResetStaffAfterRestart`. 순서를 바꾸면 복구가 직원을 오류 상태로 만든다.
- stream-json 이벤트는 `TaskEvent`(text/tool/tool_result/result/error/system)로 짧게 요약해 저장한다. 원문 JSON 전체를 DB나 WebSocket으로 보내지 않는다.
- WebSocket 메시지 형식(`employee`, `employee_removed`, `task`, `task_event`)을 바꾸면 프론트 타입도 같이 고친다. 응답 스키마 필드도 마찬가지다.
- 테이블 이름(`office`, `employee`, `task`, `taskevent`)과 컬럼은 이전 구조와 같다. 기존 `data/` DB가 그대로 열린다.
- **마이그레이션이 아직 없다.** `create_all`은 기존 테이블에 컬럼을 추가하지 않는다. 테이블 컬럼을 바꾸면 로컬 `data/auco-company.db`를 지워야 한다고 보고에 적거나, 마이그레이션 도구 도입을 먼저 제안한다.
- `data/`와 `.venv/`는 커밋하지 않는다.
