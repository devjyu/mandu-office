import { DEV_TAG } from "@/lib/chat";

/** 한 번의 응답에서 도구를 호출할 수 있는 최대 단계 수 */
export const MAX_TOOL_ROUNDS = 5;

/** 개발 권한이 없는 에이전트 프롬프트 끝에 붙는 안내 */
export const DEV_REDIRECT = `저장소를 조회하거나 PR을 만드는 일은 직접 할 수 없다. 개발 관련 요청에는 메시지 앞에 ${DEV_TAG} 태그를 붙여 달라고 안내한다.`;
