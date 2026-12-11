-- 1단계에서 만든 people, workout_logs, llm_usage 표에 service_role 권한을 준다.
-- 새 Supabase 프로젝트는 public 스키마의 새 표에 권한을 자동으로 주지 않아,
-- 크레딧 헤더(rpc/llm_usage_daily)가 "permission denied for table llm_usage"(42501)로 실패했다.
-- Supabase SQL Editor에서 수동 실행한다. 여러 번 실행해도 안전하다.
--
-- 배포 순서: 코드 변경이 없으므로 이 SQL만 실행하면 된다. 실행 후 새로고침하면 헤더에 크레딧이 보인다.
-- RLS는 그대로 켜져 있고 anon·authenticated에는 아무 권한도 주지 않는다.
--
-- 롤백:
--   revoke select, insert, update, delete on public.people, public.workout_logs, public.llm_usage from service_role;

begin;

grant select, insert, update, delete on public.people to service_role;
grant select, insert, update, delete on public.workout_logs to service_role;
grant select, insert, update, delete on public.llm_usage to service_role;

commit;

notify pgrst, 'reload schema';

-- 확인(세 줄 모두 true):
--   select t, has_table_privilege('service_role', 'public.' || t, 'select, insert')
--   from unnest(array['people', 'workout_logs', 'llm_usage']) as t;
