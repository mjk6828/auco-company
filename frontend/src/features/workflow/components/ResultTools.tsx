"use client";

import { useMemo, useState } from "react";
import {
  blogFields,
  blogHtml,
  bodyWithTags,
  charCount,
  fileName,
  hashTags,
  plainText,
  youtubeFields,
  type BlogFields,
} from "../model/exportResult";
import type { ResultFormat } from "../types";

/** The write page of whoever is signed in to Naver. The app only opens it: the owner pastes and publishes. */
const NAVER_WRITE = "https://blog.naver.com/GoBlogWrite.naver";

const FAILED = "복사하지 못했어요. 글을 직접 골라 복사해 주세요.";

/** Plain text to the clipboard (no clipboard API outside a secure context, e.g. http://<LAN-IP>: rejects). */
export function copyText(text: string): Promise<void> {
  return Promise.resolve().then(() => navigator.clipboard.writeText(text));
}

/** 📝 HTML (built by the app, see `blogHtml`) and the same text without marks. Where the browser can't put HTML on the
 * clipboard only the plain text goes: resolves to false then. */
async function copyRich(html: string, plain: string): Promise<boolean> {
  if (typeof ClipboardItem !== "undefined" && typeof navigator.clipboard?.write === "function") {
    try {
      await navigator.clipboard.write([
        new ClipboardItem({
          "text/html": new Blob([html], { type: "text/html" }),
          "text/plain": new Blob([plain], { type: "text/plain" }),
        }),
      ]);
      return true;
    } catch {
      // e.g. a browser that refuses text/html: the plain text below
    }
  }
  await copyText(plain);
  return false;
}

/** ⬇️ a file made here in the browser (nothing goes to the server). */
function download(name: string, text: string, type: string) {
  const url = URL.createObjectURL(new Blob([text], { type: `${type};charset=utf-8` }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.rel = "noopener";
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000); // slow disks and Safari may still be reading it
}

/** The 결과물 card's ways to take the text out, by the recipe's 결과물 모양: 📝 블로그 칸별 복사(칸이 없으면 통째로), 📺 유튜브 칸별 복사, ⬇️ 파일로
 * 저장. Nothing here is drawn as HTML: the text stays text on screen. */
export function ResultTools({
  text,
  format,
  title,
  date,
}: {
  /** The 결과물 (agent output). */
  text: string;
  format: ResultFormat;
  /** For the file name: the recipe's name at the run. */
  title: string;
  date: Date | null;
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
            onClick={() => download(fileName(title, date, "md"), text, "text/markdown")}
          >
            .md
          </button>
          <button
            type="button"
            className="btn btn-ghost !px-2 !py-0.5 text-xs"
            title="꾸밈 기호를 뺀 글 (.txt)"
            aria-label="글자만(.txt)으로 저장"
            onClick={() => download(fileName(title, date, "txt"), plainText(text), "text/plain")}
          >
            .txt
          </button>
        </span>
      </div>
      {/* always there, filled when something happens: a live region added already filled is often not read */}
      <p className={`text-sm empty:hidden ${said?.bad ? "text-[#d14b4b]" : "text-[#2f9461]"}`} role="status">
        {said?.line ?? ""}
      </p>
      {blog && <BlogPanel fields={blog} />}
      {format === "youtube" && <YoutubePanel text={text} />}
    </div>
  );
}

/** One 칸: its name, how it starts, its length and 복사. */
function CopyRow({
  name,
  preview,
  count,
  over = false,
  copied,
  hint,
  onCopy,
}: {
  name: string;
  preview: string;
  count: string;
  over?: boolean;
  copied: boolean;
  hint?: string;
  onCopy: () => void;
}) {
  return (
    <div className="flex items-center gap-2 rounded-lg bg-white px-2 py-1 text-sm">
      <span className="w-20 shrink-0 font-display">{name}</span>
      <span className="min-w-0 flex-1 truncate text-ink-soft" title={preview}>
        {preview.split("\n")[0]}
      </span>
      <span className={`shrink-0 text-xs ${over ? "font-display text-[#d14b4b]" : "text-ink-soft"}`}>
        {over && "⚠️ "}
        {count}
      </span>
      <button
        type="button"
        className="btn btn-ghost shrink-0 !px-2 !py-0.5 text-xs"
        title={hint ?? `${name} 복사`}
        aria-label={copied ? `${name} 복사했어요` : `${name} 복사`}
        onClick={onCopy}
      >
        {copied ? "✓ 복사했어요" : "복사"}
      </button>
    </div>
  );
}

/** 📝 제목 and 본문(with the tags at its end) for the blog's write page, each with 복사, and a link that opens the page. A 칸 stays marked as
 * copied: the owner goes back and forth between two windows. */
function BlogPanel({ fields }: { fields: BlogFields }) {
  const [copied, setCopied] = useState<string[]>([]);
  const [note, setNote] = useState<{ line: string; bad: boolean } | null>(null);
  const post = useMemo(() => bodyWithTags(fields), [fields]);
  const body = useMemo(() => plainText(post), [post]);
  const tags = useMemo(() => hashTags(fields.tags), [fields]);

  function copy(name: string, work: Promise<boolean | void>) {
    work.then(
      (rich) => {
        setNote(rich === false ? { line: "이 브라우저에서는 꾸밈 없이 글자만 복사돼요.", bad: false } : null);
        setCopied((c) => (c.includes(name) ? c : [...c, name]));
      },
      () => setNote({ line: FAILED, bad: true }),
    );
  }

  return (
    <div
      className="flex flex-col gap-1.5 rounded-xl border-2 border-[#cfeedd] bg-[#f4fcf7] p-2"
      role="group"
      aria-label="블로그 칸"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-display text-sm">📝 블로그에 차례로 붙여넣기</p>
        <a className="btn btn-primary !py-1 text-sm" href={NAVER_WRITE} target="_blank" rel="noopener noreferrer">
          네이버 글쓰기 열기 ↗
        </a>
      </div>
      {fields.hasCheck && (
        <p className="text-xs text-ink-soft">👀 글 끝의 &quot;올리기 전에 볼 것&quot;을 먼저 읽어 주세요. 이 부분은 복사되지 않아요.</p>
      )}
      {fields.title && (
        <CopyRow
          name="1. 제목"
          preview={fields.title}
          count={`${charCount(fields.title)}자`}
          copied={copied.includes("title")}
          onCopy={() => copy("title", copyText(fields.title))}
        />
      )}
      <CopyRow
        name={`${fields.title ? 2 : 1}. 본문${tags && "·태그"}`}
        preview={body}
        count={`${charCount(body)}자`}
        copied={copied.includes("body")}
        hint="소제목·굵게·목록·표·인용·링크를 살려서 복사해요(다른 꾸밈과 HTML은 글자로)"
        onCopy={() => copy("body", copyRich(blogHtml(post), body))}
      />
      {tags && (
        <p className="text-xs text-ink-soft">
          🏷️ 태그 {tags.split(" ").length}개는 글 끝에 #태그로 붙어요. 네이버가 발행 창의 태그로 옮겨 주니 따로 넣지 않아도 돼요.
        </p>
      )}
      <p className={`text-sm empty:hidden ${note?.bad ? "text-[#d14b4b]" : "text-ink-soft"}`} role="status">
        {note?.line ?? ""}
      </p>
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
