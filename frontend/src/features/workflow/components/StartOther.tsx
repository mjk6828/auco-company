"use client";

export const AUTO_LABEL = "⭐ 앱이 알아서 고르기(첫 번째 후보)";

/** Next to ▶: this run only, the other way of picking than the recipe's own. */
export function StartOther({ auto, disabled, onStart }: { auto: boolean; disabled: boolean; onStart: () => void }) {
  return (
    <button
      type="button"
      className="btn btn-ghost !py-1.5 text-sm"
      disabled={disabled}
      title={auto ? "이번만 조사가 끝나면 멈추고, 내가 고른 것으로 이어 해요" : "이번만 묻지 않고 첫 번째 후보로 끝까지 해요"}
      onClick={onStart}
    >
      {auto ? "🙋 내가 골라 돌리기" : "⭐ 알아서 골라 돌리기"}
    </button>
  );
}
