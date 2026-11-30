// 한글은 URL에서 제외해 "…/pull/1입니다"처럼 붙은 조사가 링크에 섞이지 않게 한다.
const URL_PATTERN = /(https?:\/\/[^\s<>"'`ㄱ-ㆎ가-힣]+)/g;

function count(text: string, char: string) {
  return text.split(char).length - 1;
}

/** 문장 부호, 마크다운 강조, 짝이 없는 닫는 괄호를 URL 끝에서 떼어낸다. */
function trimUrl(url: string): string {
  let end = url.length;
  while (end > 0) {
    const head = url.slice(0, end);
    const last = head[end - 1];
    const unmatched =
      (last === ")" && count(head, ")") > count(head, "(")) ||
      (last === "]" && count(head, "]") > count(head, "["));
    if (!unmatched && !".,;:!?*~}".includes(last)) break;
    end--;
  }
  return url.slice(0, end);
}

export default function Linkified({ text }: { text: string }) {
  // 캡처 그룹으로 split하면 홀수 번째 조각이 URL이다.
  return text.split(URL_PATTERN).map((part, index) => {
    if (index % 2 === 0) return part;
    const url = trimUrl(part);
    return (
      <span key={index}>
        <a
          href={url}
          target="_blank"
          rel="noopener noreferrer"
          className="break-all underline underline-offset-2"
        >
          {url}
        </a>
        {part.slice(url.length)}
      </span>
    );
  });
}
