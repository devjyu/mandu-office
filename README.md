# 만두 오피스

반려견 캐릭터 에이전트들이 일하는 개인 비서 웹앱(PWA)이다. 만두가 요청을 받아 각 담당 에이전트에게 위임하고, 결과를 모아 답한다.

- 웹: Next.js(App Router), Vercel 배포
- 데이터: Supabase(대화 기록, 공용 기억, 할 일), GitHub 비공개 저장소(Obsidian vault)
- 모델: Claude, OpenAI, Gemini를 에이전트별로 골라 쓴다(`.env`의 `*_MODEL`)

## 새 PC에서 세팅하기

목표는 이 문서만 보고 30분 안에 로컬에서 실행하는 것이다.

### 1. 준비물

| 항목 | 내용 |
| --- | --- |
| Node.js | 22 (CI와 같은 버전) |
| Git | 저장소 clone용 |
| `.env` 백업 | 비밀번호 관리자에 보관한 값. 없으면 각 콘솔에서 키를 다시 발급한다 |

### 2. 코드 받기와 설치

```bash
git clone https://github.com/devjyu/mandu-office.git
cd mandu-office
npm ci
```

### 3. 환경변수

```bash
cp .env.example .env.local
```

비밀번호 관리자에 백업한 값을 `.env.local`에 채운다. 각 항목의 뜻은 `.env.example`의 주석에 있다. 최소한 아래가 있어야 채팅이 동작한다.

| 변수 | 없으면 |
| --- | --- |
| `APP_PASSWORD` | 잠금 화면을 통과할 수 없음 |
| `ANTHROPIC_API_KEY`, `CLAUDE_MODEL` | 기본 모델 호출 실패 |
| `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` | 대화 기록·기억·할 일 저장 실패 |
| `VAULT_GITHUB_*` | 옵시디언 저장·조회 도구 실패 |
| `TAVILY_API_KEY` | 웹검색 도구 실패 |

`.env*` 파일은 `.gitignore`에 들어 있다. 저장소에 절대 올리지 않는다.

### 4. Supabase (새 프로젝트일 때만)

기존 프로젝트를 그대로 쓰면 이 단계는 건너뛴다.

1. Supabase에서 새 프로젝트를 만든다.
2. SQL Editor에서 `supabase/migrations/`의 파일을 **파일명 순서대로** 실행한다. 첫 파일(`..._base_schema.sql`)이 테이블을 만들고, 나머지가 컬럼을 추가한다. 모두 여러 번 실행해도 안전하다.
3. Project Settings → API에서 URL과 `service_role` 키를 `.env.local`에 넣는다.

무료 프로젝트는 일주일 동안 활동이 없으면 일시 중지된다. 중지되면 대시보드에서 다시 켠다.

### 5. Obsidian vault 저장소

vault는 별도 비공개 저장소(`VAULT_GITHUB_REPO`)다. 폴더 구성은 `src/lib/vault.ts`의 `VAULT_FOLDERS`가 기준이다.

| 폴더 | 내용 |
| --- | --- |
| `00_Inbox` | 분류가 애매한 문서 |
| `00_Profile` | 나·가족·반려견 기본 정보, 식성향, 재무 스냅샷 |
| `01_Wedding` | 웨딩 |
| `02_Pets` | 반려견 |
| `03_Finance` | 재무 개인 메모 |
| `04_Fitness` | 운동·건강 |
| `05_Study` | 공부·자격증 |
| `06_Schedule` | 일정 |
| `07_Projects` | 사이드 프로젝트 |
| `08_People` | 인맥 |

폴더는 에이전트가 처음 저장할 때 자동으로 생긴다. 미리 만들 필요는 없다.

### 6. 실행과 확인

```bash
npm run dev        # http://localhost:3000
npm run lint
npm run typecheck
npm test
```

브라우저에서 잠금 화면을 통과한 뒤 총괄방에 "안녕"을 보내 만두가 답하는지 확인한다.

## 배포

`main`에 머지하면 Vercel이 자동 배포한다. 환경변수는 Vercel 프로젝트 설정(Environment Variables)에 따로 넣는다.

PR마다 GitHub Actions(`.github/workflows/`)가 lint, typecheck, test를 실행한다.

## DB 변경 규칙

- 스키마를 바꿀 때는 `supabase/migrations/`에 `YYYYMMDDHHMMSS_설명.sql`로 새 파일을 추가한다. 기존 파일은 고치지 않는다.
- 파일 머리에 목적, 실행 순서(코드 배포 전·후), 확인 쿼리, 롤백 쿼리를 적는다.
- SQL은 Supabase SQL Editor에서 직접 실행한다. 자동 실행되지 않는다.
