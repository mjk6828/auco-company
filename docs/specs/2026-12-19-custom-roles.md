# 2026-12-19 나만의 직무 (📇 직무 카드)

상태: 설계. 구현 전.

## 왜

지금 직무는 프론트 코드의 6개(`staff/model/presets.ts`의 `ROLE_PRESETS`)뿐이다. 백엔드는 직무를 아무 글자로나 받지만, 채용 창은 6개 칩만 보여준다. 팀마다 "마케터", "데이터 분석가", "CS 담당"처럼 다른 직무가 필요하다. 직무를 직접 만들어 두고, 다음 채용 때 칩으로 다시 고를 수 있게 한다.

## 정한 방향 (사용자와 합의: "저장해 두고 다시 고르는" 방식)

- **직무 카드**는 직원을 뽑을 때 쓰는 틀이다. 이름, 이모지, 업무 스타일(페르소나), 🔁 기본 업무, 🧰 추천 스킬을 담는다.
- 직무 카드는 **앱 전체에서 하나의 목록**이다(스킬 보관함처럼). 사무실마다 따로 두지 않는다. 같은 사람이 여러 팀을 운영할 때 다시 만들지 않게 하기 위해서다.
- **기본 직무 6개**는 그대로 두고 고칠 수 없다. 대신 "📋 복제해서 고치기"로 내 직무를 만든다. 기본 직무를 고치면 앱이 업데이트될 때 어느 쪽을 따를지 애매해지기 때문이다.
- **직원은 채용할 때 직무 카드의 내용을 복사해 간다**(지금처럼). 카드를 나중에 고치거나 지워도 이미 있는 직원은 바뀌지 않는다. 직원의 업무 스타일·기본 업무는 직원마다 따로 고칠 수 있어야 하고, 일하는 중인 직원의 지시문이 몰래 바뀌면 안 되기 때문이다.

## 화면

- **직원 채용·정보 창의 직무 칸**
  - 칩: 기본 직무 6개, 그 뒤에 내 직무들. 마지막에 **＋ 새 직무**.
  - 내 직무 칩을 고르면 칩 옆에 **✏️**(카드 고치기)가 보인다.
  - 직무를 고르면 지금처럼 업무 스타일·기본 업무·추천 스킬을 채운다. 사용자가 이미 고친 글은 덮지 않는다(로드맵 0번에서 정한 규칙 그대로). 추천 스킬은 지금처럼 "미리 체크"만 한다.
  - 창 아래에 **📇 지금 내용으로 직무 저장**: 지금 적힌 직무 이름·업무 스타일·기본 업무·고른 스킬로 카드를 만든다(이미 있는 내 직무 이름이면 그 카드를 고칠지 묻는다). "직원 하나를 잘 다듬은 뒤 그 설정을 틀로 남기는" 흐름이다.
- **직무 카드 창** (＋ 새 직무, ✏️, 📋 복제해서 고치기에서 열림)
  - 이름(한 줄, 20자까지), 이모지(고르기 + 직접 입력), 업무 스타일, 🔁 기본 업무, 🧰 추천 스킬(SkillPicker 재사용, 최대 8개).
  - 버튼: 저장 / 지우기(확인 한 번). 지울 때 "이 직무로 뽑은 직원은 그대로예요"를 보여준다.
  - 고칠 때도 "이미 있는 직원은 바뀌지 않아요"를 작게 보여준다.
- 맵 이름표, 직원 패널, 사무실 목록의 직무 이모지는 **직원에게 저장된 이모지**를 쓴다(아래 `role_emoji`). 카드를 지워도 🧑‍💼로 바뀌지 않는다.

## 백엔드 설계

staff 컨텍스트 안에 애그리거트를 하나 더한다. 직무는 직원을 뽑는 틀이라 staff 바깥에서 쓸 일이 없다.

- 애그리거트 **`RoleCard`** (`staff/domain/role_card.py`)
  - `id`, `name`, `emoji`, `persona`, `routine`, `skills: list[int]`, `created_at`, `updated_at`
  - 규칙
    - `name`: 앞뒤 공백 제거, 1~20자, 한 줄(`isprintable`), 기본 직무 이름과 겹치면 안 됨, 내 직무끼리 유일(대소문자 무시). 직무 이름은 시스템 프롬프트(`working as '<role>'`)와 회의 명단에 들어가므로 짧은 한 줄로 막는다.
    - `emoji`: 1~8자, 공백·제어 문자 없음. 빈 값이면 🧑‍💼.
    - `persona` ≤ 4000자, `routine` ≤ 4000자(`MAX_ROUTINE`와 같게).
    - `skills`: 최대 8개(`MAX_SKILLS`). 새로 넣는 스킬은 사용 중(active)이어야 한다. 이미 있던 것은 꺼져 있어도 남겨 둔다(`Employee.set_skills`와 같은 규칙, 같은 `SkillLibrary` 포트).
  - 내 직무는 최대 30개(`MAX_ROLE_CARDS`).
- **기본 직무**는 DB에 넣지 않고 코드 상수 `BUILTIN_ROLES`(`staff/domain/role_card.py`)로 둔다. 지금 프론트 `ROLE_PRESETS`의 내용(이름, 이모지, 페르소나, 기본 업무)을 그대로 옮기고, 추천 스킬은 지금 `ROLE_SKILLS`의 이름 목록으로 둔다. 프론트의 `ROLE_PRESETS`·`ROLE_SKILLS`는 없앤다(목록의 주인은 백엔드 하나).
- **추천 스킬 돌려주기**: 목록 API는 직무마다 `recommended_skills: int[]`(지금 사용 중인 스킬만)를 돌려준다.
  - 내 직무: 저장한 id 중 사용 중인 것.
  - 기본 직무: 이름 목록을 보관함의 slug·이름과 느슨하게 맞춰 찾은 것(지금 `recommendedFor`의 규칙을 백엔드로 옮김). `SkillLibrary` 포트에 "사용 중인 스킬의 id·slug·이름 목록"을 하나 더한다.
- **Employee**
  - `role_emoji: str`를 더한다. 채용·수정 때 받는다. 비면 🧑‍💼.
  - `role` 검증을 직무 카드 이름과 같게 맞춘다(1~20자 한 줄). 이미 있는 직원은 고칠 때만 검사한다.
  - `Employee.role`은 지금처럼 글자로 남긴다. 직무 카드 id를 참조하지 않는다(위 "복사해 간다").
- **유스케이스**: `ListRoles`, `CreateRole`, `UpdateRole`, `DeleteRole`. 스킬이 지워지면(`SkillRemoved`) 직무 카드에서도 뗀다(`DetachSkill`과 함께, `main.py`에서 연결). 직원의 `DetachSkill`처럼 모든 행을 먼저 저장하고 알린다.
- **API**
  - `GET /api/roles` → 기본 직무 + 내 직무. 각 항목 `{id | null, builtin, name, emoji, persona, routine, skills, recommended_skills}`. 기본 직무는 `id: null`, `builtin: true`.
  - `POST /api/roles`, `PATCH /api/roles/{id}`, `DELETE /api/roles/{id}`(204). 기본 직무는 고칠 수 없으니 id가 없다.
  - 직원 채용·수정 API에 `role_emoji`를 더한다.
- **실시간**: `role`, `role_removed` WebSocket 메시지(staff `infrastructure/live.py`). 다른 탭에서 만든 직무도 칩에 바로 보인다.
- **마이그레이션 `0006`**
  - 표 `role_card`(id, name UNIQUE, emoji, persona, routine, skills JSON `'[]'`, created_at, updated_at).
  - `employee.role_emoji` (NOT NULL, `server_default '🧑‍💼'`, batch). 기존 행은 기본 직무 이름이면 그 이모지로 채운다(마이그레이션 안에 이름→이모지 6개를 적어 `op.execute`로 UPDATE, 앱 코드 import 없이).

## 프론트 설계

- staff feature에 `types.ts`의 `RoleCard`, `api.ts`의 직무 호출, 훅 `useRoles`(목록 + `role`/`role_removed` 실시간), 컴포넌트 `RoleChips`, `RoleCardDialog`를 둔다. 순수 로직(직무를 골랐을 때 폼 채우기, "지금 내용으로 저장" 값 만들기, 이름 검사)은 `model/roles.ts`에 두고 테스트한다.
- `roleEmoji(role)`(이름으로 찾기)를 없애고 `employee.role_emoji`를 쓴다. `office-floor`의 맵·패널·연출(`Actor.roleEmoji`)도 바꾼다.
- skill feature의 `recommendedFor`는 직무 이름 대신 `recommended_skills` id 목록을 받는다(의존 방향 `staff → skill`은 그대로).
- 남이 만든 글이 아니어도 직무 이름·이모지는 텍스트로만 그린다.

## 안전장치

- 직무 이름·업무 스타일·기본 업무는 사용자가 쓴 글이지만 시스템 프롬프트에 들어간다. 이름은 한 줄 20자로 막아 프롬프트 모양을 깨지 못하게 하고, 업무 스타일은 지금 직원의 페르소나와 같은 길(`system_prompt` → `--append-system-prompt`)로만 넘긴다. 직무 카드 때문에 새로 생기는 전달 경로는 없다. 에이전트 출력이 직무 카드를 만들거나 고치는 길은 만들지 않는다(화면 버튼으로만).
- 직무 카드의 추천 스킬도 검토(사용하기)를 마친 스킬만 새로 넣을 수 있다. 카드는 "미리 체크"만 하고, 실제로 붙는 것은 채용 때 `Employee.set_skills`가 다시 검사한다.
- 카드를 고쳐도 일하는 직원의 지시문은 바뀌지 않는다(복사).

## 이번 범위가 아닌 것

- 기본 직무 숨기기·순서 바꾸기.
- 직무 카드를 파일로 내보내기·가져오기, 인터넷에서 받기.
- 카드를 고칠 때 그 직무의 직원들에게 한꺼번에 반영하기.
- 직무별 기본 권한 모드·모델.

## 태스크

각 태스크는 커밋하고, 끝나면 독립 리뷰 에이전트가 리뷰하고, 지적은 fix 커밋으로 고친다.

1. **백엔드 도메인 + 마이그레이션 0006**: `RoleCard`, `BUILTIN_ROLES`, `Employee.role_emoji`·직무 이름 검증, 저장소, 마이그레이션(기존 행 이모지 채우기 포함). 도메인·마이그레이션 테스트.
2. **백엔드 유스케이스·API·실시간**: `ListRoles`·`CreateRole`·`UpdateRole`·`DeleteRole`, 추천 스킬 풀이, `SkillRemoved` 반응, 채용·수정의 `role_emoji`, `role`/`role_removed`. `tests/app/` 흐름 테스트.
3. **프론트 데이터**: 타입·api·`useRoles`·`model/roles.ts`(+테스트), `ROLE_PRESETS`·`ROLE_SKILLS` 제거, `role_emoji`로 바꾸기, `recommendedFor`를 id 목록으로.
4. **프론트 화면**: 직무 칩(내 직무, ＋ 새 직무, ✏️), `RoleCardDialog`(복제해서 고치기, 지우기 확인), "📇 지금 내용으로 직무 저장".
5. **문서·확인**: README 사용법, CLAUDE.md(바운디드 컨텍스트 표, WebSocket 메시지 목록, 프론트 실시간 타입), 로드맵. 임시 데이터로 띄워 브라우저에서 만들기·고치기·복제·지우기·채용 확인.
