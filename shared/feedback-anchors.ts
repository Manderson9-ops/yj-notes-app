// 앱 의견(T-FB2) 짚을 곳 등록표: data-fb 아이디 → 고정 이름·소스 파일 (docs/06 §2-4, ADR-0013).
// 상대 import 가 없어서 node 로 직접 도는 도구(tools/admin/feedback.ts)도 쓴다. 서버는 여기 있는 아이디만 저장한다.
// 아이디는 지우지 않는다: 안 쓰면 retired: true 로 남기고, 이름을 바꾸면 옛 것을 retired 로 두고 새 것을 더한다.

export interface FeedbackAnchor {
  /** 고정 화면 이름(20자 이하). 화면에 그려진 글자를 읽어 만들지 않는다. */
  label: string;
  /** 그 아이디가 적힌 소스 파일(저장소 기준). 도구와 시험만 쓴다. */
  src: string;
  retired?: true;
}

export const FEEDBACK_ANCHORS = {
  home: { label: "홈", src: "src/pages/HomePage.tsx" },
  logs: { label: "기록 목록", src: "src/pages/LogsPage.tsx" },
  "logs-edit": { label: "기록 쓰기", src: "src/pages/LogEditorPage.tsx" },
  notes: { label: "알림장 목록", src: "src/pages/NotesPage.tsx" },
  note: { label: "알림장 하루", src: "src/pages/NoteDetailPage.tsx" },
  ask: { label: "물어보기", src: "src/pages/AskPage.tsx" },
  "ask-detail": { label: "질문 상세", src: "src/pages/AskDetailPage.tsx" },
  library: { label: "자료", src: "src/features/library/LibraryPage.tsx" },
  doc: { label: "자료 글", src: "src/features/library/DocPage.tsx" },
  checkups: { label: "검진", src: "src/features/library/CheckupsPage.tsx" },
  growth: { label: "성장", src: "src/features/library/GrowthPage.tsx" },
  settings: { label: "설정", src: "src/pages/SettingsPage.tsx" },
  design: { label: "디자인 미리보기", src: "src/pages/DesignPreview.tsx" },
  shell: { label: "머리·탭 막대", src: "src/app/AppShell.tsx" },
} as const satisfies Record<string, FeedbackAnchor>;

export type FbId = keyof typeof FEEDBACK_ANCHORS;

/** 등록표에 있는 아이디인지(`retired` 포함). `constructor` 같은 상속 키는 아니다. */
export function isKnownAnchor(id: string): id is FbId {
  return Object.hasOwn(FEEDBACK_ANCHORS, id);
}
