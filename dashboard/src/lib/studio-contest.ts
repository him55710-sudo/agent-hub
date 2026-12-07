export function contestGoal(source: string, deadline: string, goal: string) {
  let official: URL;
  try { official = new URL(source.trim()); }
  catch { throw Error("공식 공고의 전체 HTTPS 주소를 입력해 주세요."); }
  if (official.protocol !== "https:" || official.username || official.password || official.href.length > 350)
    throw Error("공식 공고의 HTTPS 주소를 확인해 주세요.");
  const due = new Date(deadline);
  if (!deadline || !Number.isFinite(due.getTime()) || due.getTime() <= Date.now())
    throw Error("앞으로 남은 마감 일시를 입력해 주세요.");
  if (!goal.trim()) throw Error("준비할 결과물과 완료 조건을 입력해 주세요.");
  const brief = [
    `공식 공고: ${official.href}`, `제출 마감: ${due.toISOString()} (UTC)`,
    `목표와 완료 조건: ${goal.trim()}`,
    "공식 규정의 참가 자격, 팀 구성, AI 사용·공개 의무, 저작권과 제출 형식을 근거 링크와 함께 검토하세요. 확인 못 한 항목을 표시하고 결과물 초안과 제출 전 체크리스트를 작성하세요. 등록·제출·결제는 운영자 확인으로 남기세요.",
  ].join("\n");
  if (brief.length > 850) throw Error("공고 주소와 목표가 너무 깁니다. 완료 조건을 간단히 줄여 주세요.");
  return brief;
}
