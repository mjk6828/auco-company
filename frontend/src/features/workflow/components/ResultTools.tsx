"use client";

import { useMemo, useState } from "react";
import {
  blogFields,
  blogHtml,
  charCount,
  fileName,
  plainText,
  youtubeFields,
} from "../model/exportResult";
import type { ResultFormat } from "../types";
import { BlogPanel } from "./BlogPanel";
import { CopyRow } from "./CopyRow";
import { FAILED, copyRich, copyText, download } from "./clipboard";

const textFile = (text: string, type: string) => new Blob([text], { type: `${type};charset=utf-8` });

/** The 결과물 card's ways to take the text out, by the recipe's 결과물 모양: 📝 블로그 칸별 복사(칸이 없으면 통째로), 📺 유튜브 칸별 복사, ⬇️ 파일로
 * 저장. Nothing here is drawn as HTML: the text stays text on screen. */
export function ResultTools({
  text,
  format,
  title,
  date,
  run,
}: {
  /** The 결과물 (agent output). */
  text: string;
  format: ResultFormat;
  /** For the file name: the recipe's name at the run. */
  title: string;
  date: Date | null;
  /** The run's id. */
  run: number;
}) {
  const [said, setSaid] = useState<{ line: string; bad?: boolean } | null>(null);

  function tell(line: string, bad = false) {
    setSaid({ line, bad });
    if (!bad) setTimeout(() => setSaid((s) => (s?.line === line ? null : s)), 6000);
  }

  const blog = useMemo(() => (format === "blog" ? blogFields(text) : null), [format, text]);

  function copyBlog() {
    copyRich(blogHtml(text), plainText(text)).then(
      (rich) =>
        tell(
          rich
            ? "복사했어요! 네이버 블로그 글쓰기 창에 붙여넣어 주세요."
            : "복사했어요. 이 브라우저에서는 꾸밈 없이 글자만 복사돼요.",
        ),
      () => tell(FAILED, true),
    );
  }

  return (
    <div className="mt-2 flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        {format === "blog" && !blog && (
          <button
            type="button"
            className="btn btn-primary !py-1 text-sm"
            title="제목·굵게·목록·표·인용·링크를 살려서 복사해요(다른 꾸밈과 HTML은 글자로)"
            onClick={copyBlog}
          >
            📝 블로그용 복사
          </button>
        )}
        <span className="flex items-center gap-1 text-sm text-ink-soft" role="group" aria-label="파일로 저장">
          ⬇️ 파일로 저장
          <button
            type="button"
            className="btn btn-ghost !px-2 !py-0.5 text-xs"
            title="글 그대로 (.md)"
            aria-label="마크다운(.md)으로 저장"
            onClick={() => download(fileName(title, date, "md"), textFile(text, "text/markdown"))}
          >
            .md
          </button>
          <button
            type="button"
            className="btn btn-ghost !px-2 !py-0.5 text-xs"
            title="꾸밈 기호를 뺀 글 (.txt)"
            aria-label="글자만(.txt)으로 저장"
            onClick={() => download(fileName(title, date, "txt"), textFile(plainText(text), "text/plain"))}
          >
            .txt
          </button>
        </span>
      </div>
      {/* always there, filled when something happens: a live region added already filled is often not read */}
      <p className={`text-sm empty:hidden ${said?.bad ? "text-[#d14b4b]" : "text-[#2f9461]"}`} role="status">
        {said?.line ?? ""}
      </p>
      {blog && <BlogPanel key={text} fields={blog} fileTitle={title} date={date} run={run} />}
      {format === "youtube" && <YoutubePanel text={text} />}
    </div>
  );
}

/** 📺 제목·설명·태그·썸네일 문구·대본, each with 복사 and its length against YouTube's limit. */
function YoutubePanel({ text }: { text: string }) {
  const fields = youtubeFields(text);
  const [copied, setCopied] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (fields.length === 0)
    return (
      <p className="rounded-xl bg-cream px-3 py-2 text-xs text-ink-soft">
        📺 결과물에서 제목·설명·태그 칸을 찾지 못했어요. 📋 복사로 글 전체를 복사해 주세요. (결과물 단계 지시에 &quot;## 제목&quot;,
        &quot;## 설명&quot;, &quot;## 태그&quot; 같은 칸 제목으로 써 달라고 적어 두면 칸마다 복사할 수 있어요.)
      </p>
    );

  return (
    <div
      className="flex flex-col gap-1.5 rounded-xl border-2 border-[#ffd6d6] bg-[#fff7f7] p-2"
      role="group"
      aria-label="유튜브 칸"
    >
      <p className="font-display text-sm">📺 유튜브에 칸별로 붙여넣기</p>
      {fields.map((f) => {
        const n = charCount(f.text);
        return (
          <CopyRow
            key={f.name}
            name={f.name}
            preview={f.text}
            count={f.limit === null ? `${n}자` : `${n}/${f.limit}자`}
            over={f.over}
            copied={copied === f.name}
            hint={f.over ? `유튜브 한도(${f.limit}자)를 넘어요. 붙여넣은 뒤 줄여 주세요.` : undefined}
            onCopy={() =>
              copyText(f.text).then(
                () => {
                  setError(null);
                  setCopied(f.name);
                  setTimeout(() => setCopied((c) => (c === f.name ? null : c)), 2000);
                },
                () => setError(FAILED),
              )
            }
          />
        );
      })}
      {fields.some((f) => f.name === "태그") && <p className="text-[11px] text-ink-soft">태그는 쉼표로 이어 한 줄로 복사해요.</p>}
      {error && (
        <p className="text-sm text-[#d14b4b]" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
