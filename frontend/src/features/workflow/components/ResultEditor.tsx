import { useEffect, useRef, useState } from "react";
import { charCount } from "../model/exportResult";
import { MAX_EDIT, editProblem } from "../model/resultEdit";

/** ✏️ 글 고치기: the whole 결과물 as text. The words stay here when saving fails, and 취소 asks once when there is
 * something to lose. */
export function ResultEditor({
  text,
  from,
  onWords,
  onSave,
  onClose,
}: {
  /** What to start with: `from`, or words left unsaved earlier. */
  text: string;
  /** What is saved now: the same words are no change. */
  from: string;
  /** Every change, so nothing is lost when the owner goes elsewhere in the app. */
  onWords: (words: string) => void;
  /** Rejects with the reason (Korean) when it was not saved. */
  onSave: (text: string) => Promise<void>;
  onClose: () => void;
}) {
  const [words, setWords] = useState(text);
  const [busy, setBusy] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  const [resumed] = useState(text !== from);
  const changed = words !== from;
  const why = editProblem(words, from);

  useEffect(() => {
    if (resumed) return; // it opened by itself: the owner may have come for something else (🙋)
    box.current?.focus();
    box.current?.setSelectionRange(0, 0); // the browser puts the cursor at the end: start at the title
    if (box.current) box.current.scrollTop = 0;
  }, [resumed]);

  useEffect(() => {
    if (!changed) return;
    const ask = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", ask);
    return () => window.removeEventListener("beforeunload", ask);
  }, [changed]);

  async function save() {
    if (busy || why) return;
    setBusy(true);
    setError(null);
    try {
      await onSave(words);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-2 rounded-xl border-2 border-[#ffd59a] bg-[#fffaf3] p-3">
      <label className="flex flex-col gap-1">
        <span className="font-display text-sm">✏️ 글 고치기</span>
        <textarea
          ref={box}
          className="input h-[55vh] min-h-60 resize-y font-sans text-sm leading-relaxed"
          value={words}
          readOnly={busy}
          onChange={(e) => {
            setWords(e.target.value);
            onWords(e.target.value);
            setLeaving(false);
          }}
        />
      </label>
      {resumed && <p className="text-sm text-[#a86a10]">저장하지 않은 글이 남아 있어서 이어서 열었어요.</p>}
      <p className="text-xs text-ink-soft">
        <code>## 제목</code>, <code>## 본문</code> 같은 줄과 <code>```카드</code> 칸은 앱이 글을 나눌 때 써요. 그대로 두고 안의 글만
        고쳐 주세요. 결과물 폴더의 파일은 바뀌지 않아요. ({charCount(words).toLocaleString()}/{MAX_EDIT.toLocaleString()})
      </p>
      <p className="text-sm text-[#d14b4b] empty:hidden" role="alert">
        {error ?? (changed && why ? why : "")}
      </p>
      <div className="flex flex-wrap items-center justify-end gap-2">
        {leaving ? (
          <>
            <span className="text-sm" role="alert">고친 내용이 사라져요. 그만할까요?</span>
            <button type="button" className="btn btn-danger !py-1 text-sm" onClick={onClose}>
              그만하기
            </button>
            <button type="button" className="btn btn-ghost !py-1 text-sm" autoFocus onClick={() => {
                setLeaving(false);
                box.current?.focus();
              }}>
              계속 고치기
            </button>
          </>
        ) : (
          <button
            type="button"
            className="btn btn-ghost !py-1 text-sm"
            disabled={busy}
            onClick={() => (changed ? setLeaving(true) : onClose())}
          >
            취소
          </button>
        )}
        <button type="button" className="btn btn-primary !py-1 text-sm" disabled={busy || why !== null} title={why ?? undefined} onClick={save}>
          {busy ? "저장하는 중…" : "💾 저장"}
        </button>
      </div>
    </div>
  );
}
