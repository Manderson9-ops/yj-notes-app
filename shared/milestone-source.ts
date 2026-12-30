// 이정표의 출처 이름·주소(source_id + 월령)와 「지금 목록」 규칙. 서버와 화면이 같이 쓴다.

export interface MilestoneSource {
  name: string;
  url: string | null;
}

const CDC_PAGES: Readonly<Record<number, string>> = {
  9: "9-months",
  12: "1-year",
  15: "15-months",
  18: "18-months",
  24: "2-years",
  30: "30-months",
  36: "3-years",
  48: "4-years",
  60: "5-years",
};

const cdcUrl = (page: string): string => `https://www.cdc.gov/act-early/milestones/${page}.html`;

/** 상담 안내의 원문(이정표 화면 아래에 늘 보인다). */
export const CDC_ACT_EARLY_URL = cdcUrl("3-years");

export function milestoneSource(sourceId: string, ageMonth: number): MilestoneSource {
  if (sourceId === "CDC") {
    const page = CDC_PAGES[ageMonth];
    return { name: "미국 질병통제예방센터(CDC)", url: page ? cdcUrl(page) : null };
  }
  if (sourceId === "WHO") {
    return {
      name: "세계보건기구(WHO)",
      url: "https://www.who.int/tools/child-growth-standards/standards/motor-development-milestones",
    };
  }
  return { name: sourceId, url: null };
}

/** 「목록」인 월령(오름차순). 항목이 1개뿐인 월령(WHO 운동 항목)은 목록으로 치지 않는다. */
export function listAges(itemAges: readonly number[]): number[] {
  const counts = new Map<number, number>();
  for (const a of itemAges) counts.set(a, (counts.get(a) ?? 0) + 1);
  return [...counts]
    .filter(([, n]) => n > 1)
    .map(([a]) => a)
    .sort((a, b) => a - b);
}

/** 지금 목록 = 월령 이하에서 가장 큰 목록 월령. 없으면 null. */
export function currentListAge(
  itemAges: readonly number[],
  ageMonths: number | null,
): number | null {
  if (ageMonths === null) return null;
  return (
    listAges(itemAges)
      .filter((a) => a <= ageMonths)
      .at(-1) ?? null
  );
}
