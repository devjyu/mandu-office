-- 파일 첨부 Phase 1-C: messages 테이블에 attachments_meta 컬럼 추가
-- Supabase SQL Editor에서 수동 실행한다(자동 실행되지 않음). 여러 번 실행해도 안전하다.
-- 사용자 메시지(user 행)에 붙은 첨부의 가벼운 메타데이터만 JSON 배열로 저장한다.
-- 원본 파일(base64)과 추출한 텍스트는 용량 절약을 위해 저장하지 않는다. 첨부가 없는 행과 기존 행은 null이다.
--
-- 항목 형식: { "name": "memo.txt", "mime": "text/plain", "kind": "image|text|docx", "size": 1234 }
--   size는 디코딩한 원본 파일의 바이트 수다.
--
-- 배포 순서: 코드는 첨부가 있을 때만 이 컬럼을 보내고 select에는 넣지 않는다.
-- 따라서 SQL 실행 전에 배포해도 첨부 없는 대화는 정상 저장되지만, 첨부가 있는 대화는 저장에 실패한다(답변은 정상).
-- 첨부 기능을 쓰기 전에 이 SQL을 먼저 실행한다.

begin;

alter table public.messages
  add column if not exists attachments_meta jsonb null;

alter table public.messages
  drop constraint if exists messages_attachments_meta_check;
alter table public.messages
  add constraint messages_attachments_meta_check
  check (attachments_meta is null or jsonb_typeof(attachments_meta) = 'array');

commit;

-- 확인:
--   select column_name, data_type, is_nullable
--   from information_schema.columns
--   where table_schema = 'public' and table_name = 'messages' and column_name = 'attachments_meta';
--
-- 롤백(저장된 첨부 메타데이터가 사라진다. 코드를 먼저 되돌린 뒤 실행한다):
--   alter table public.messages drop constraint if exists messages_attachments_meta_check;
--   alter table public.messages drop column if exists attachments_meta;
