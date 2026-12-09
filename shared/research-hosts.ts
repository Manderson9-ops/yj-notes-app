// 서버가 아는 허용 호스트 목록(docs/04 §3-4 ②, docs/12 §9-2 첫 목록과 같은 값). 집 PC 목록은 이 안에 든 것만 실린다.
export const RESEARCH_HOSTS: readonly string[] = [
  "cdc.gov",
  "healthychildren.org",
  "aap.org",
  "aacap.org",
  "who.int",
  "nhs.uk",
  "zerotothree.org",
];
export const RESEARCH_HOSTS_DENY: readonly string[] = [
  "publications.aap.org",
  "wwwnc.cdc.gov",
  "stacks.cdc.gov",
];

const under = (host: string, base: string): boolean => host === base || host.endsWith(`.${base}`);

/** 호스트가 허용 목록 안이고 제외 목록 밖인가(이름과 하위 도메인에 맞는다). */
export function hostAllowed(host: string): boolean {
  const h = host.toLowerCase();
  if (RESEARCH_HOSTS_DENY.some((d) => under(h, d))) return false;
  return RESEARCH_HOSTS.some((a) => under(h, a));
}
