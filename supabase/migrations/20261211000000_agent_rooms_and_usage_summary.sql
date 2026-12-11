-- 리뉴얼: 에이전트별 대화방, 위임 출처(parent_id), 크레딧 헤더용 사용량 집계 함수
-- Supabase SQL Editor에서 수동 실행한다(자동 실행되지 않음). 여러 번 실행해도 안전하다.
--
-- 1) messages.room에 전문 에이전트 방(merry, kanu, dubu, hodu, uyu, tudy)을 허용한다.
--    기존 general(만두방)·dev(개발방) 대화는 그대로다.
-- 2) messages.parent_id: 다른 방에서 위임받아 생긴 대화가 어느 메시지에서 왔는지 가리킨다.
--    예: 만두방에서 만두가 호두에게 물으면, 호두방에 (만두의 질문, 호두의 답) 두 행이 생기고
--    둘 다 parent_id로 만두방의 만두 답변 행을 가리킨다. 원본이 지워지면 null이 된다.
-- 3) llm_usage_daily(since): 한국 날짜·에이전트·모델별 토큰 합계. 헤더의 크레딧 표시에 쓴다.
--    PostgREST 기본 설정은 집계 함수를 막으므로 함수로 만든다. service role만 실행할 수 있다.
--
-- 배포 순서: 이 SQL을 먼저 실행한 뒤 코드를 배포(머지)한다.
--   코드가 parent_id를 조회하고 새 방 이름을 저장하므로, SQL 없이 배포하면 대화 조회·저장이 실패한다.

begin;

alter table public.messages
  drop constraint if exists messages_room_check;
alter table public.messages
  add constraint messages_room_check
  check (room in ('general', 'dev', 'merry', 'kanu', 'dubu', 'hodu', 'uyu', 'tudy'));

alter table public.messages
  add column if not exists parent_id uuid null
  references public.messages (id) on delete set null;

create index if not exists messages_parent_id_idx
  on public.messages (parent_id)
  where parent_id is not null;

create or replace function public.llm_usage_daily(since timestamptz)
returns table (
  day date,
  agent text,
  provider text,
  model text,
  input_tokens bigint,
  output_tokens bigint,
  calls bigint
)
language sql
stable
security invoker
set search_path = public
as $$
  select
    (u.created_at at time zone 'Asia/Seoul')::date as day,
    u.agent,
    u.provider,
    u.model,
    sum(u.input_tokens)::bigint as input_tokens,
    sum(u.output_tokens)::bigint as output_tokens,
    count(*)::bigint as calls
  from public.llm_usage u
  where u.created_at >= since
  group by 1, 2, 3, 4
  order by 1, 2, 3, 4;
$$;

revoke all on function public.llm_usage_daily(timestamptz) from public, anon, authenticated;
grant execute on function public.llm_usage_daily(timestamptz) to service_role;

commit;

-- PostgREST가 새 함수를 바로 알도록 스키마 캐시를 다시 읽게 한다.
notify pgrst, 'reload schema';

-- 확인:
--   select conname, pg_get_constraintdef(oid) from pg_constraint where conname = 'messages_room_check';
--   select * from public.llm_usage_daily(date_trunc('month', now()));
--
-- 롤백(코드를 먼저 되돌린 뒤 실행한다. 전문 에이전트 방의 대화는 general로 옮겨진다):
--   drop function if exists public.llm_usage_daily(timestamptz);
--   drop index if exists public.messages_parent_id_idx;
--   alter table public.messages drop column if exists parent_id;
--   update public.messages set room = 'general' where room not in ('general', 'dev');
--   alter table public.messages drop constraint if exists messages_room_check;
--   alter table public.messages add constraint messages_room_check check (room in ('general', 'dev'));
