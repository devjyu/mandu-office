# 만두 오피스: 작업 안내

이 파일은 세션마다 코드베이스를 다시 탐색하지 않도록 구조와 규칙을 요약한다. 구조가 바뀌면 이 파일도 같이 고친다.

## 명령

- `npm run lint` · `npm run typecheck` · `npm test` (vitest). CI가 PR마다 이 셋을 돌린다. 커밋 전에 셋 다 통과시킨다.
- 테스트 하나만: `npx vitest run src/lib/vault-read.test.ts`

## 구조

| 경로 | 역할 |
| --- | --- |
| `src/app/api/chat/route.ts` | 채팅 API: 요청 검증, 첨부, 대화 저장. 실행은 `src/agents/runtime.ts`에 맡긴다 |
| `src/agents/<id>.ts` | 에이전트별 페르소나 프롬프트 |
| `src/agents/prompt.ts` | 프롬프트 조립(페르소나 + 도구 안내 + 프로필 + 최근 기억), `SYSTEM_PROMPTS` |
| `src/agents/context.ts` | 프롬프트에 싣는 사용자 맥락: vault `00_Profile/나.md`(2,500자, 10분 캐시)와 최근 공용 기억(1,500자) |
| `src/agents/tools.ts` | 도구 정의와 에이전트별 도구 권한(`toolsFor`) |
| `src/agents/runtime.ts` | 도구 실행(`runTool`), 에이전트 간 협업(`ask_agent`), `runAgent` |
| `src/app/api/{auth,messages,tasks}/route.ts` | 잠금, 대화 기록, 할 일 보드 API |
| `src/app/api/{usage,unread}/route.ts` | 크레딧 헤더(llm_usage 집계 × 단가), 방별 안 읽은 수용 답변 시각 |
| `src/lib/chat.ts` | 에이전트 registry(`AGENT_REGISTRY`: id·이름·이모지·태그·위임 가능 여부), `ROOMS`(만두방 general · 개발방 dev · 전문 에이전트별 방), `roomForAgent`, `TASK_CATEGORIES` (클라이언트와 공용) |
| `src/lib/llm/` | 모델 어댑터. `index.ts`가 `<ID>_MODEL`/`<ID>_FALLBACK_MODEL` 환경변수로 provider·모델을 고른다 |
| `src/lib/supabase.ts` | Supabase REST 호출(messages, memories, tasks). service role 키, 서버 전용 |
| `src/lib/vault*.ts` | Obsidian vault(GitHub 저장소) 저장·목록·읽기 도구. 폴더 목록은 `vault.ts`의 `VAULT_FOLDERS` |
| `src/lib/{memory,task}-tool.ts`, `web-search.ts` | 에이전트 도구(공용 기억, 할 일, Tavily 검색) |
| `src/lib/{people,workout}-tool.ts` | 카누의 인맥(people 표), 우유의 운동·체중(workout_logs 표) 도구 |
| `src/lib/google-sheets.ts`, `finance-tool.ts` | 가계부 구글 시트(서비스 계정). 호두는 전체 탭 조회·거래 기록, 메리는 결혼예산 탭만 조회 |
| `src/lib/llm/pricing.ts`, `usage-summary.ts` | 모델 단가표(`LLM_PRICES`로 덮어씀)와 사용량 요약(원화 추정) |
| `src/lib/unread.ts` | 방별 마지막으로 읽은 시각(localStorage)과 안 읽은 수 계산 |
| `src/lib/delegation.ts` | 협업(`ask_agent`) 제한과 트레이스. 만두는 전문 에이전트에게, 전문 에이전트는 동료와 만두(일정 담당)에게 묻는다. 질문받은 에이전트는 다시 묻지 못한다(`collabTargetsFor`는 `chat.ts`). 성공한 위임은 질문받은 에이전트의 방에도 (질문, 답) 두 행으로 저장된다(`parent_id` = 원래 답변 행, 만두가 질문받은 경우는 제외) |
| `src/lib/*attachments*.ts`, `docx-text.ts` | 파일 첨부 검증·변환(합계 3MB) |
| `src/components/` | `OfficeShell`(헤더 + 오늘 체크·맵·대화 3단, 모바일은 탭), `ChatRoom`(화면 상태 전체), `RoomTabs`(방 목록·안 읽은 수), `UsageMeter`(크레딧), `DelegationTrace`(위임 카드), `OfficeMap`, `BoardView` |
| `supabase/migrations/` | 수동 실행 SQL. 새 변경은 새 파일로 추가 |

## 새 에이전트 추가

1. `src/lib/chat.ts`의 `AGENT_REGISTRY`에 한 줄 추가(위임 대상이면 `delegatable: true`, `role`)
2. `src/agents/<id>.ts`에 프롬프트를 만들고 `src/agents/prompt.ts`의 `SYSTEM_PROMPTS`에 연결
3. 위임 대상이면 `supabase/migrations/`에 `messages_room_check`를 넓히는 SQL을 추가한다(방 id = 에이전트 id)
4. typecheck가 알려 주는 `Record<AgentId, …>`(오피스 맵 좌표·목걸이 등)를 채운다
5. `.env.example`에 `<ID>_MODEL`, `<ID>_FALLBACK_MODEL` 추가

## 규칙

- 코드 주석, 커밋 메시지, 사용자에게 보이는 문구는 한국어로 쓴다. 커밋은 `feat:`/`fix:`/`chore:` 접두사를 붙인다.
- 새 환경변수를 읽으면 `.env.example`에 주석과 함께 추가한다.
- 새 DB 컬럼·테이블은 `supabase/migrations/`에 새 SQL 파일로 추가하고, 배포 순서와 롤백을 머리 주석에 적는다.
- 머지는 사용자가 직접 한다.
- 소스 파일은 CRLF 줄바꿈이다. sed 같은 셸 치환보다 편집 도구를 쓴다.

## 로드맵

계획 문서: https://claude.ai/artifact/211aKhS3JsbSUnNXBn9Wq6 (0~4단계, 에이전트 역할, 비용). 작업 전에 해당 단계 항목을 확인한다.
