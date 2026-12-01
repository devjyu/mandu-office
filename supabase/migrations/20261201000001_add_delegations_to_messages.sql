-- 만두 에이전트 위임 1단계: messages 테이블에 delegations 컬럼 추가
-- Supabase SQL Editor에서 수동 실행한다(자동 실행되지 않음). 여러 번 실행해도 안전하다.
-- 만두가 하위 에이전트에게 위임한 내역(누구에게 무엇을 시켜 어떤 답을 받았는지)을
-- 최종 답변(assistant 행)에 JSON 배열로 함께 저장한다. 위임이 없는 행과 기존 행은 null이다.
--
-- 항목 형식: { "agent": "merry", "brief": "...", "reply": "...", "status": "ok|error|timeout", "ms": 1234 }
--
-- 주의: 코드가 select에 delegations를 명시하므로, 이 SQL을 먼저 실행한 뒤에 코드를 배포(머지)한다.

begin;

alter table public.messages
  add column if not exists delegations jsonb null;

alter table public.messages
  drop constraint if exists messages_delegations_check;
alter table public.messages
  add constraint messages_delegations_check
  check (delegations is null or jsonb_typeof(delegations) = 'array');

commit;

-- 확인:
--   select column_name, data_type, is_nullable
--   from information_schema.columns
--   where table_schema = 'public' and table_name = 'messages' and column_name = 'delegations';
--
-- 롤백(저장된 위임 내역이 사라진다. 코드를 먼저 되돌린 뒤 실행한다):
--   alter table public.messages drop constraint if exists messages_delegations_check;
--   alter table public.messages drop column if exists delegations;
