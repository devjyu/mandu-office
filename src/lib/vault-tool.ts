import type { ToolDef } from "@/lib/llm";
import { VAULT_FOLDERS, VAULT_MODES } from "@/lib/vault";

/** 옵시디언(mandu-vault) 저장 도구. 위임받지 않은 모든 에이전트에게 준다. */
export const VAULT_TOOLS: ToolDef[] = [
  {
    name: "save_to_obsidian",
    description:
      "긴 문서(리서치, 공부 정리, 가이드, 체크리스트)를 장기 지식 저장소(GitHub 비공개 저장소 mandu-vault, 옵시디언)에 마크다운 파일로 저장한다. frontmatter(title, date, tags, category)는 서버가 만든다. 사용자가 '옵시디언에 저장해 줘', '볼트에 정리해 줘'처럼 저장을 요청했을 때만 호출한다. 짧은 사실이나 선호는 save_memory를 쓴다.",
    parameters: {
      type: "object",
      properties: {
        folder: {
          type: "string",
          enum: [...VAULT_FOLDERS],
          description:
            "저장 폴더. 01_Wedding 웨딩, 02_Pets 반려견, 03_Finance 재테크, 04_Fitness 운동·건강, 05_Study 공부·업무, 06_Schedule 일정, 07_Projects 사이드 프로젝트(SNS·블로그 등), 00_Inbox 분류가 애매할 때",
        },
        title: {
          type: "string",
          description:
            "문서 제목이자 파일명. 나중에 찾기 쉽게 구체적으로 쓴다. 최대 80자. 특수문자(/ : * ? # ^ [ ] 등)는 자동으로 제거된다.",
        },
        content: {
          type: "string",
          description:
            "마크다운 본문. frontmatter(---)는 쓰지 않는다. 제목과 같은 H1은 반복하지 않고 ## 소제목, 목록, 표로 구조화한다. 최대 50,000자",
        },
        tags: {
          type: "array",
          items: { type: "string" },
          description:
            "옵시디언 태그 (선택, 최대 10개). # 없이 짧은 키워드로 쓴다. 예: 스드메, 예산",
        },
        mode: {
          type: "string",
          enum: [...VAULT_MODES],
          description:
            "create(기본, 이미 있으면 오류) / append(기존 문서 끝에 추가) / replace(본문 교체, 사용자가 바꿔 달라고 했을 때만)",
        },
      },
      required: ["folder", "title", "content"],
    },
  },
];

/** save_memory와 save_to_obsidian의 역할 구분 안내. 위임받지 않은 에이전트의 프롬프트에 붙는다. */
export function buildVaultGuide(): string {
  return `[장기 지식 보관 - 옵시디언]
저장 수단은 두 가지이고 역할이 다르다.
- save_memory: 짧은 핵심 사실·선호·결정을 한두 문장으로 저장한다. 모든 에이전트의 프롬프트에 매번 주입되는 DB다.
- save_to_obsidian: 길이가 있는 리서치, 공부 정리, 가이드, 체크리스트처럼 나중에 찾아 읽을 문서를 mandu-vault에 마크다운으로 저장한다. 프롬프트에는 주입되지 않는다.
- 사용자가 "옵시디언에 저장해 줘", "볼트에 정리해 줘"처럼 요청했을 때만 즉시 저장하고, 저장했다고 평소 말투대로 짧게 알린다(경로 포함). 요청이 없으면 길고 가치 있는 정리 뒤에 "옵시디언에 저장할까요?"라고 제안만 하고 임의로 저장하지 않는다.
- 둘 다 필요하면 문서는 save_to_obsidian으로 저장하고, "OO 가이드를 vault 05_Study에 저장함" 같은 한 줄 요약만 save_memory로 남긴다. 긴 내용을 save_memory에 넣지 않는다.
- folder는 주제에 맞게 고른다(${VAULT_FOLDERS.join(", ")}). 애매하면 00_Inbox를 쓴다.
- content에는 frontmatter 없이 마크다운 본문만 쓴다. 저장할 내용은 대화에서 확인된 사실과 받은 답변에 근거하고, 지어내지 않는다. 확인하지 못한 내용은 추측이라고 표시한다.
- 이미 있는 파일이라는 오류가 나면 임의로 덮어쓰지 말고, 이어 쓸지(append) 바꿀지(replace) 사용자에게 묻는다. replace는 사용자가 명시적으로 원했을 때만 쓴다.`;
}
