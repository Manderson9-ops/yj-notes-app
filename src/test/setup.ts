import "@testing-library/jest-dom/vitest";
import { configure } from "@testing-library/react";

// 느린 PC·병렬 실행에서 지연 로딩 화면(lazy 라우트)이 1초 안에 안 뜨는 일이 있어 비동기 대기를 넉넉히 둔다.
configure({ asyncUtilTimeout: 5000 });

// jsdom 에는 <dialog> 모달이 없다: 열림 속성만 흉내 낸다(시험이 따로 덮어써도 된다).
if (typeof HTMLDialogElement !== "undefined" && !("showModal" in HTMLDialogElement.prototype)) {
  Object.defineProperty(HTMLDialogElement.prototype, "showModal", {
    configurable: true,
    writable: true,
    value: function showModal(this: HTMLDialogElement) {
      this.setAttribute("open", "");
    },
  });
  Object.defineProperty(HTMLDialogElement.prototype, "close", {
    configurable: true,
    writable: true,
    value: function close(this: HTMLDialogElement) {
      this.removeAttribute("open");
    },
  });
}
