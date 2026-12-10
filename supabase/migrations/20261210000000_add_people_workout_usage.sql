-- 1단계: people(인맥), workout_logs(운동 기록), llm_usage(모델 토큰 사용량) 테이블 추가
-- Supabase SQL Editor에서 수동 실행한다(자동 실행되지 않음). 여러 번 실행해도 안전하다.
--
-- 배포 순서: 이 SQL을 먼저 실행한 뒤 코드를 배포(머지)한다.
--   llm_usage가 없어도 채팅은 정상 동작하지만, 사용량 저장이 실패해 서버 로그에 오류가 남는다.
-- 서버는 service role 키로만 접근한다. RLS를 켜고 정책을 두지 않아 anon 키로는 읽고 쓸 수 없다.

begin;

-- 인맥. 카누가 관리한다. vault 08_People/사람들.md의 표를 옮겨 쓴다.
create table if not exists public.people (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  -- 가족, 연인, 예비 시댁, 친구, 직장 등 자유 형식
  relation text null,
  -- 친함 단계. 0: 3개월, 1: 6개월, 2: 1년마다 연락
  closeness smallint null check (closeness between 0 and 2),
  -- 생일 'MM-DD'. 연도는 모르는 경우가 많아 받지 않는다. 음력이면 메모에 적는다.
  birthday text null check (birthday is null or birthday ~ '^(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$'),
  last_contacted_on date null,
  memo text null,
  created_at timestamptz not null default timezone('utc'::text, now()),
  updated_at timestamptz not null default timezone('utc'::text, now())
);

create unique index if not exists people_name_key on public.people (name);

-- 운동·몸 기록. 우유가 관리한다.
create table if not exists public.workout_logs (
  id uuid primary key default gen_random_uuid(),
  -- 운동한 날(한국 날짜)
  performed_on date not null default (timezone('Asia/Seoul'::text, now()))::date,
  -- 걷기, 필라테스, 스트레칭 등 자유 형식. 몸무게만 기록할 때는 '체중'
  kind text not null,
  duration_min integer null check (duration_min is null or duration_min between 1 and 600),
  -- 체감 강도 1(가벼움)~3(힘듦)
  intensity smallint null check (intensity between 1 and 3),
  body_weight_kg numeric(5, 1) null check (body_weight_kg is null or body_weight_kg between 20 and 300),
  note text null,
  created_at timestamptz not null default timezone('utc'::text, now())
);

create index if not exists workout_logs_performed_on_idx
  on public.workout_logs (performed_on desc);

-- 모델 호출 한 번의 토큰 사용량. 크레딧 대시보드와 비용 통제에 쓴다.
create table if not exists public.llm_usage (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default timezone('utc'::text, now()),
  -- 호출한 에이전트 id(mandu, merry 등)
  agent text not null,
  provider text not null check (provider in ('claude', 'openai', 'gemini')),
  model text not null,
  input_tokens integer not null default 0 check (input_tokens >= 0),
  output_tokens integer not null default 0 check (output_tokens >= 0),
  -- 채팅방(general, dev). 채팅 밖의 호출(예: 아침 브리핑)은 null
  room text null
);

create index if not exists llm_usage_created_at_idx
  on public.llm_usage (created_at desc);

alter table public.people enable row level security;
alter table public.workout_logs enable row level security;
alter table public.llm_usage enable row level security;

commit;

-- 확인:
--   select tablename, rowsecurity from pg_tables
--   where schemaname = 'public' and tablename in ('people', 'workout_logs', 'llm_usage');
--
-- 이번 달 에이전트별 토큰 합계:
--   select agent, provider, model, sum(input_tokens) as input, sum(output_tokens) as output
--   from public.llm_usage
--   where created_at >= date_trunc('month', now())
--   group by 1, 2, 3 order by 4 desc;
--
-- 롤백(저장된 데이터가 사라진다. 코드를 먼저 되돌린 뒤 실행한다):
--   drop table if exists public.llm_usage;
--   drop table if exists public.workout_logs;
--   drop table if exists public.people;
