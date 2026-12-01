-- 채팅방 분리 1-1단계: messages 테이블에 room 컬럼 추가
-- Supabase SQL Editor에서 수동 실행한다(자동 실행되지 않음). 여러 번 실행해도 안전하다.
-- 기존 행은 모두 'general'(총괄방)로 채워져 기존 통합 회의실 대화가 그대로 이어진다.

begin;

alter table public.messages
  add column if not exists room text not null default 'general';

alter table public.messages
  drop constraint if exists messages_room_check;
alter table public.messages
  add constraint messages_room_check check (room in ('general', 'dev'));

create index if not exists messages_room_created_at_idx
  on public.messages (room, created_at desc, id desc);

commit;

-- 확인:
--   select room, count(*) from public.messages group by room;
--
-- 롤백(dev 방 대화의 방 구분 정보가 사라진다):
--   drop index if exists public.messages_room_created_at_idx;
--   alter table public.messages drop column if exists room;
