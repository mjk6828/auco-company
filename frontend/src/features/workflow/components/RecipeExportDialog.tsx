"use client";

import { useState } from "react";
import type { Employee } from "@/features/staff";
import { Modal } from "@/shared/ui";
import { fileName } from "../model/exportResult";
import { privateHints, recipeFileText } from "../model/recipeFile";
import { orderOf } from "../model/steps";
import type { Workflow } from "../types";
import { download } from "./clipboard";

/** 📦 ⬇️ the saved recipe as a file: what goes in, what stays, and places that look private. */
export function RecipeExportDialog({ workflow: w, employees, onClose }: { workflow: Workflow; employees: Employee[]; onClose: () => void }) {
  const [saved, setSaved] = useState<string | null>(null);
  const hints = privateHints(w, orderOf(w.nodes, w.edges));

  function save() {
    const name = fileName(w.title, new Date(), "auco.json");
    download(name, new Blob([recipeFileText(w, employees)], { type: "application/json" }));
    setSaved(name);
  }

  return (
    <Modal title="📦 레시피 내보내기" onClose={onClose}>
      <div className="flex flex-col gap-3 text-sm">
        <p>
          <b>{w.title}</b> 레시피를 파일 하나로 저장해요. 다른 사무실이나 다른 컴퓨터에서 ⬆️ 파일로 가져오기로 열 수 있어요.
        </p>
        <div className="rounded-2xl bg-cream px-3 py-2 text-xs text-ink-soft">
          <p>담아요: 단계와 지시, 화살표와 조건, 채울 칸 안내, 결과물 모양, 🔑 단계 허락, 담당의 이름과 직무</p>
          <p className="mt-1">담지 않아요: 실행 기록, 결과물, ⏰ 예약, 📤 발행 설정, 직원의 권한</p>
        </div>
        {hints.length > 0 && (
          <div className="rounded-2xl bg-[#fff3d6] px-3 py-2" role="alert">
            <p>⚠️ 남에게 보이면 안 되는 글이 있을 수 있어요.</p>
            <ul className="mt-1 list-disc pl-5 text-xs">
              {hints.map((h) => (
                <li key={h}>{h}</li>
              ))}
            </ul>
          </div>
        )}
        <p className="text-xs text-ink-soft">지시에 적은 글은 그대로 담겨요. 앱이 다 찾아내지는 못하니, 남에게 주기 전에 직접 한 번 읽어 보세요.</p>
        {saved && <p role="status">✅ 다운로드 폴더에 저장했어요: {saved}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            닫기
          </button>
          <button type="button" className="btn btn-primary" onClick={save}>
            ⬇️ 파일로 저장
          </button>
        </div>
      </div>
    </Modal>
  );
}
