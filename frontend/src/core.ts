import init from "../generated/meetly.js";

let loading: ReturnType<typeof init> | undefined;

// Share the first download across features. A failed request must not poison retries.
export function loadCore() {
  return loading ??= init().catch(() => {
    loading = undefined;
    throw new Error("처리 모듈을 불러오지 못했어요. 다시 시도해 주세요.");
  });
}
