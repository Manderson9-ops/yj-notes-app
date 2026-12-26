// 서버가 아는 허용 호스트 목록과 호스트 등급(docs/04 §3-4 ②, docs/12 §9-2 첫 목록과 같은 값). 집 PC 목록은 이 안에 든 것만 실린다.
export const USE_CLASSES = ["가", "나", "다"] as const;
export type UseClass = (typeof USE_CLASSES)[number];
const under = (host: string, base: string): boolean => host === base || host.endsWith(`.${base}`);

const HOSTS: Record<string, UseClass | "page"> = {
  "cdc.gov": "가",
  "healthychildren.org": "다",
  "aap.org": "다",
  "aacap.org": "다",
  "who.int": "page",
  "nhs.uk": "가",
  "zerotothree.org": "다",
  "health.kdca.go.kr": "page",
  "i-nuri.go.kr": "page",
  "mentalhealth.go.kr": "page",
  "ncmh.go.kr": "page",
  "mogef.go.kr": "page",
};
export function hostClass(host: string): UseClass | "page" {
  const h = host.toLowerCase();
  return Object.entries(HOSTS).find(([base]) => under(h, base))?.[1] ?? "다";
}
export const stricter = (a: UseClass, b: UseClass): UseClass =>
  USE_CLASSES.indexOf(a) >= USE_CLASSES.indexOf(b) ? a : b;
/** 주소의 호스트가 글을 저장하지 않는 「다」 호스트인가. 읽지 못하는 주소도 「다」다. */
export function linkOnly(url: string): boolean {
  try {
    return hostClass(new URL(url).hostname) === "다";
  } catch {
    return true;
  }
}

/** NHS 안내를 우리 말로 옮긴 줄에 붙이는 고정 글(T-K5). */
export const NHS_LICENSE =
  "Contains public sector information licensed under the Open Government Licence v3.0.";

export const RESEARCH_HOSTS: readonly string[] = Object.keys(HOSTS);
export const RESEARCH_HOSTS_DENY: readonly string[] = [
  "publications.aap.org",
  "wwwnc.cdc.gov",
  "stacks.cdc.gov",
];

/** 호스트가 허용 목록 안이고 제외 목록 밖인가(이름과 하위 도메인에 맞는다). */
export function hostAllowed(host: string): boolean {
  const h = host.toLowerCase();
  if (RESEARCH_HOSTS_DENY.some((d) => under(h, d))) return false;
  return RESEARCH_HOSTS.some((a) => under(h, a));
}
