// font-subset: skip (본문 글만: 장식 글꼴 대상이 아니다 — tools/fonts/collect.ts)
import { useQuery } from "@tanstack/react-query";
import type { ResearchMe } from "../../../shared/research-view.ts";
import { api } from "../../lib/api";

// 같은 출처 서버의 응답이라 모양 검사는 하지 않고 형만 붙인다(번들 한도).
const meParse = { parse: (x: unknown) => x as ResearchMe };

/** 이 기기의 표시값·관리자 기기인가·켜짐인가. 실패하면 꺼짐으로 본다(화면 요소를 그리지 않는다). */
export function useResearchMe() {
  return useQuery({
    queryKey: ["research", "me"],
    queryFn: () => api("GET", "/research/me", { schema: meParse }),
    retry: false,
  });
}

/** 관리자 기기이고 켜져 있는가(질문 상세 메뉴·「바로 검토하기」가 이 값으로만 보인다). */
export const isAdminDevice = (me: ResearchMe | undefined): boolean =>
  me?.admin === true && me.enabled;
