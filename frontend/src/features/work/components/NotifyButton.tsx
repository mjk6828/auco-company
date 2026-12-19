"use client";

import { useNotifySetting } from "../hooks/useApprovalAlerts";

const LOOK = {
  on: { label: "🔔 승인 알림", title: "켜져 있어요: 이 탭을 안 보고 있을 때 승인 요청이 오면 알려 줘요. 누르면 꺼요" },
  off: { label: "🔕 승인 알림", title: "켜면 다른 탭·앱에 있을 때 승인 요청이 오면 브라우저 알림으로 알려 줘요" },
  denied: { label: "🔕 알림 막힘", title: "브라우저가 이 사이트의 알림을 막았어요. 주소창의 사이트 설정에서 알림을 허용해 주세요" },
  unsupported: { label: "🔕 알림 없음", title: "이 브라우저는 알림을 지원하지 않아요" },
} as const;

/** 🔔 승인 알림 on/off (remembered in this browser). */
export function NotifyButton() {
  const [state, toggle] = useNotifySetting();
  const look = LOOK[state];
  return (
    <button
      type="button"
      className={`flex items-center gap-1 rounded-full px-3 py-1 text-sm shadow-sm ${
        state === "on" ? "bg-[#ffe7c7] ring-2 ring-[#ffcf8a]" : "bg-white hover:bg-[#fff6ec]"
      } ${state === "denied" || state === "unsupported" ? "opacity-60" : ""}`}
      aria-pressed={state === "on"}
      onClick={toggle}
      title={look.title}
    >
      {look.label}
    </button>
  );
}
