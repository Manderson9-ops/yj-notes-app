import { readFileSync } from "node:fs";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { mockApi } from "./vite-plugins/mock-api.ts";

const pkg = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8")) as {
  version: string;
};

// 배포 워크플로가 DEPLOY_SHA(커밋 40자 hex)를 주면 앞 7자리, 아니면 빈 문자열(docs/06 §2-3).
const sha = process.env.DEPLOY_SHA ?? "";
const build = /^[0-9a-f]{40}$/.test(sha) ? sha.slice(0, 7) : "";

export default defineConfig({
  // mockApi is serve-only (apply: "serve") and gated by VITE_MOCK_API=1: never in a build.
  plugins: [react(), ...(process.env.VITE_MOCK_API === "1" ? [mockApi()] : [])],
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
    __APP_BUILD__: JSON.stringify(build),
  },
  build: {
    sourcemap: false,
    rolldownOptions: {
      output: {
        // 한 줄짜리 작은 공용 조각 몇 개를 한 덩어리로 묶어, 조각마다 붙는 머리말과 압축 단절을 줄인다(Q-PERF).
        codeSplitting: {
          groups: [
            {
              name: "small-shared",
              includeDependenciesRecursively: false,
              test: /[\\/]shared[\\/]feedback-enums\.ts$|[\\/]src[\\/](components[\\/](Screen|Chip|Notice|motion|ChipRadioGroup|notesIcons|NoteRow|QueryError|ConfirmDialog)\.tsx|lib[\\/](motionCopy|dateFormat|highlight)\.ts|features[\\/]feedback[\\/]context\.ts|features[\\/]library[\\/](ScrollRegion|VerifyBadge|LoadError)\.tsx|lib[\\/]logs[\\/]keys\.ts|lib[\\/]logs[\\/]ids\.ts)$/,
            },
            {
              // 가족 화면의 작은 공용 조각(홈·이정표·알림장 상세가 함께 쓴다).
              name: "family-shared",
              includeDependenciesRecursively: false,
              test: /[\\/](src[\\/]features[\\/]milestones[\\/](age|api|copy|labels|MilestoneCard|MilestonesPage|SummaryPage|RecorderPick|UnsavedNotice)\.tsx?|src[\\/]lib[\\/](milestoneSchemas|notesSchemas|notesApi|reloadPoll)\.ts|shared[\\/](recorders|note-text|milestone-source)\.ts)$/,
            },
          ],
        },
      },
    },
  },
  server: { host: "127.0.0.1", port: Number(process.env.E2E_PORT ?? 5173), strictPort: true },
});
