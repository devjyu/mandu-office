-- 기본 스키마: messages, memories, tasks 테이블
-- 새 Supabase 프로젝트에서 이 파일을 가장 먼저 실행하고, 그다음 나머지 마이그레이션을 파일명 순서대로 실행한다.
-- Supabase SQL Editor에서 수동 실행한다(자동 실행되지 않음). 여러 번 실행해도 안전하다.
-- 이미 운영 중인 DB에는 실행할 필요가 없다(create table if not exists라 실행해도 바뀌지 않는다).
--
-- 이 파일은 2026-12-10에 운영 DB의 컬럼 정의(information_schema)를 확인해 맞췄다. 인덱스와 RLS 설정은 운영 DB와 다를 수 있다.
-- room, delegations, attachments_meta 컬럼은 뒤의 마이그레이션이 추가한다.
--
-- 운영 DB와 비교하려면 SQL Editor에서 아래를 실행해 결과를 이 파일과 맞춰 본다.
--   select table_name, column_name, data_type, is_nullable, column_default
--   from information_schema.columns
--   where table_schema = 'public' and table_name in ('messages', 'memories', 'tasks')
--   order by table_name, ordinal_position;

begin;

-- 대화 기록. 사용자 메시지(role=user)와 에이전트 답변(role=assistant)을 한 행씩 저장한다.
create table if not exists public.messages (
  id uuid primary key default gen_random_uuid(),
  -- 'user' 또는 'assistant' (코드에서 검증)
  role text not null,
  -- 답한 에이전트 id(mandu, merry 등). 사용자 메시지는 null.
  agent text null,
  content text not null,
  created_at timestamptz not null default timezone('utc'::text, now())
);

-- 공용 기억. 모든 에이전트의 프롬프트에 실리는 짧은 사실·선호·결정.
create table if not exists public.memories (
  id uuid primary key default gen_random_uuid(),
  category text not null,
  content text not null,
  created_at timestamptz not null default timezone('utc'::text, now())
);

-- 할 일 보드. category는 src/lib/chat.ts의 TASK_CATEGORIES 중 하나(코드에서 검증).
create table if not exists public.tasks (
  id uuid primary key default gen_random_uuid(),
  category text not null,
  title text not null,
  -- 자유 형식 문자열(예: '2026-12-24', '다음 주 금요일'). 최대 100자는 코드에서 검증.
  due_date text null,
  is_completed boolean not null default false,
  created_at timestamptz not null default timezone('utc'::text, now())
);

create index if not exists messages_created_at_idx
  on public.messages (created_at, id);
create index if not exists memories_created_at_idx
  on public.memories (created_at);
create index if not exists tasks_completed_created_at_idx
  on public.tasks (is_completed, created_at desc);

-- 서버는 service role 키로만 접근한다. RLS를 켜고 정책을 두지 않아 anon 키로는 읽고 쓸 수 없게 한다.
alter table public.messages enable row level security;
alter table public.memories enable row level security;
alter table public.tasks enable row level security;

commit;

-- 확인:
--   select tablename, rowsecurity from pg_tables
--   where schemaname = 'public' and tablename in ('messages', 'memories', 'tasks');
