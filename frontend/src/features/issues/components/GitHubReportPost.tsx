"use client";

import { useState } from "react";
import { issuesApi } from "../api";
import { MAX_COMMENT, commentHref, reportDraft } from "../model/github";
import type { Issue } from "../types";

/** 🐙 GitHub에 보고 올리기: the lead's report goes to the linked GitHub issue as a comment, but only the text the
 * owner checked (and maybe edited) here, and only when they press 올리기. It is public to whoever sees the repo. */
export function GitHubReportPost({
  issue,
  leadName,
  onChanged,
}: {
  issue: Issue;
  leadName?: string;
  onChanged: (issue: Issue) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const gh = issue.github;
  if (!gh || !issue.report) return null;
  const posted = commentHref(gh.comment_url);

  async function post() {
    if (draft === null) return;
    setBusy(true);
    setError(null);
    try {
      onChanged(await issuesApi.githubComment(issue.id, draft));
      setDraft(null);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-1.5 text-sm">
      {gh.commented_at && (
        <p className="text-xs text-ink-soft">
          🐙 {new Date(gh.commented_at).toLocaleString("ko-KR")}에 GitHub에 올렸어요
          {posted && (
            <>
              {" · "}
              <a className="underline" href={posted} target="_blank" rel="noopener noreferrer">
                댓글 보기
              </a>
            </>
          )}
        </p>
      )}
      {draft === null ? (
        <button className="btn btn-ghost !px-3 !py-1 text-sm" onClick={() => setDraft(reportDraft(issue.report ?? "", leadName))}>
          🐙 GitHub에 보고 올리기{gh.commented_at ? " (또)" : ""}
        </button>
      ) : (
        <div className="space-y-1.5 rounded-2xl border-2 border-[#d9d1f2] bg-[#faf8ff] p-3">
          <p className="font-bold">
            🐙 {gh.repo}#{gh.number}에 댓글로 올려요
          </p>
          <p className="rounded-xl bg-[#fff1e6] p-2 text-xs text-[#a5531c]">
            GitHub에 올리면 저장소를 볼 수 있는 사람 모두에게 보여요. 내 컴퓨터 경로나 비밀값이 없는지 확인하고, 필요하면
            고쳐 주세요.
            {gh.commented_at && " 이미 한 번 올렸어요. 또 올리면 댓글이 하나 더 생겨요."}
          </p>
          <textarea
            className="input min-h-48 text-xs leading-5"
            value={draft}
            maxLength={MAX_COMMENT}
            onChange={(e) => setDraft(e.target.value)}
            aria-label="GitHub에 올릴 글"
          />
          <div className="flex justify-end gap-2">
            <button className="btn btn-ghost !py-1 text-sm" disabled={busy} onClick={() => setDraft(null)}>
              취소
            </button>
            <button className="btn btn-primary !py-1 text-sm" disabled={busy || !draft.trim()} onClick={post}>
              올리기
            </button>
          </div>
        </div>
      )}
      {error && <p className="text-sm text-red-500">{error}</p>}
    </div>
  );
}
