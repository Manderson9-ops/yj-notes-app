import { focusManager, MutationCache, QueryCache, QueryClient } from "@tanstack/react-query";
import { ApiError } from "./api";
import type { Session } from "./schemas";
import { sessionQueryKey } from "./session";

// 기본은 visibilitychange 만 본다: 창만 다시 잡은 때(나란히 둔 창)도 다시 읽는다.
// 다시 읽는 것은 refetchOnWindowFocus 를 켠 조회뿐이다.
focusManager.setEventListener((onFocus) => {
  if (typeof window === "undefined") return;
  const listener = () => {
    onFocus();
  };
  window.addEventListener("visibilitychange", listener);
  window.addEventListener("focus", listener);
  return () => {
    window.removeEventListener("visibilitychange", listener);
    window.removeEventListener("focus", listener);
  };
});

/** Any 401 from any call sends the app back to the PIN screen. */
export function createQueryClient(): QueryClient {
  const onError = (error: unknown) => {
    if (error instanceof ApiError && error.status === 401) {
      handleUnauthorized(client);
    }
  };
  const client: QueryClient = new QueryClient({
    queryCache: new QueryCache({ onError }),
    mutationCache: new MutationCache({ onError }),
    defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } },
  });
  return client;
}

/** 저장 중인 값·저장하지 못한 표시(features/milestones). 다시 들어온 뒤 알려야 해서 401 에도 남긴다. */
export const saveKey = ["milestone-save"] as const;

export function handleLogout(client: QueryClient): void {
  client.removeQueries({ queryKey: saveKey });
  handleUnauthorized(client);
}

export function handleUnauthorized(client: QueryClient): void {
  const kept: unknown[] = [sessionQueryKey[0], saveKey[0]];
  client.removeQueries({ predicate: (q) => !kept.includes(q.queryKey[0]) });
  // pinLength 는 서버 설정이라 로그아웃·401 뒤에도 유지한다(잃으면 PIN 화면이 자동 전송 방식에서 '확인' 방식으로 바뀐다).
  client.setQueryData<Session>(sessionQueryKey, (old) =>
    old?.pinLength === undefined
      ? { authenticated: false }
      : { authenticated: false, pinLength: old.pinLength },
  );
}
