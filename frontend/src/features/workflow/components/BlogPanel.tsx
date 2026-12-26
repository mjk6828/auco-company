import { useEffect, useMemo, useRef, useState } from "react";
import { ART_NAMES, CARD_WIDTH, FORMS, TONES, cardWords, layoutCard, lookOf, readLook, type Card, type Layout, type Look } from "../model/blogCard";
import { blogPieces, charCount, fileName, type BlogFields, type BlogPiece } from "../model/exportResult";
import { cardPng, drawCard, loadCardFonts, type CardFonts } from "./blogCardImage";
import { FAILED, copyImage, copyRich, copyText, download } from "./clipboard";
import { CopyRow } from "./CopyRow";

/** The write page of whoever is signed in to Naver. The app only opens it: the owner pastes and publishes. */
const NAVER_WRITE = "https://blog.naver.com/GoBlogWrite.naver";

type Step = { kind: "title"; text: string } | BlogPiece;

/** 📝 the post as pieces to paste in order into the blog's write page: the title, then words and 🎨 pictures in turn (Naver
 * takes them only apart), each with 복사, and one button that copies the next. A piece stays marked as copied: the owner
 * goes back and forth between two windows. */
export function BlogPanel({ fields, fileTitle, date, run }: { fields: BlogFields; fileTitle: string; date: Date | null; /** The run's id: its pictures' look. */ run: number }) {
  const [look, setLook] = useState<Look>(() => keptLook(run) ?? lookOf(run));
  const cards = useMemo(() => blogPieces(fields).pieces.some((p) => p.kind === "image"), [fields]);
  const fonts = useCardFonts(cards ? fields.body : "");
  const { pieces, tags, problems } = useMemo(
    () => blogPieces(fields, (card) => fonts && layoutCard(card, look, fonts.measure).problem),
    [fields, fonts, look],
  );
  const [copied, setCopied] = useState<number[]>([]);
  const [last, setLast] = useState(-1);
  const [note, setNote] = useState<{ line: string; bad: boolean } | null>(null);

  const steps: Step[] = [...(fields.title ? [{ kind: "title" as const, text: fields.title }] : []), ...pieces];
  const pictures = steps.some((s) => s.kind === "image");
  const waiting = cards && !fonts;
  const first = steps.find((s) => s.kind === "image" && s.card.kind === "cover");
  const coverArt = first?.kind === "image" && first.card.kind === "cover" ? first.card.art : null;
  const nameOf = (s: Step, i: number) =>
    `${i + 1}. ${s.kind === "title" ? "제목" : s.kind === "image" ? `그림 ${s.n}` : pictures ? "글" : `본문${tags && "·태그"}`}`;
  const left = steps.map((_, i) => i).filter((i) => !copied.includes(i));
  const next = left.find((i) => i > last) ?? left[0] ?? -1;

  function copy(i: number) {
    const s = steps[i];
    const work: Promise<boolean | void> =
      s.kind === "title"
        ? copyText(s.text)
        : s.kind === "text"
          ? copyRich(s.html, s.plain)
          : fonts
            ? copyImage(cardPng(layoutCard(s.card, look, fonts.measure), fonts))
            : Promise.reject(new Error("not ready"));
    work.then(
      (rich) => {
        setNote(rich === false ? { line: "이 브라우저에서는 꾸밈 없이 글자만 복사돼요.", bad: false } : null);
        setCopied((c) => (c.includes(i) ? c : [...c, i]));
        setLast(i);
      },
      () => setNote({ line: s.kind === "image" ? "그림을 복사하지 못했어요. ⬇️로 저장해서 네이버의 사진 버튼으로 넣어 주세요." : FAILED, bad: true }),
    );
  }

  /** The pictures copied before are the old ones, so they are to be copied again. */
  function change(to: Partial<Look>) {
    const changed = { ...look, ...to };
    setLook(changed);
    keepLook(run, changed);
    setCopied((c) => c.filter((i) => steps[i]?.kind !== "image"));
    setLast(-1);
    const again = copied.some((i) => steps[i]?.kind === "image");
    setNote(again ? { line: "그림 모양이 바뀌었어요. 네이버에 이미 넣은 그림은 지우고 다시 복사해 주세요.", bad: false } : null);
  }

  function save(s: Extract<Step, { kind: "image" }>) {
    if (!fonts) return;
    cardPng(layoutCard(s.card, look, fonts.measure), fonts).then(
      (png) => download(fileName(`${fileTitle} 그림 ${s.n}`, date, "png"), png),
      () => setNote({ line: "그림을 저장하지 못했어요.", bad: true }),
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
      {problems.map((p) => (
        <p key={p} className="break-words text-xs text-[#d14b4b]">
          ⚠️ {p}
        </p>
      ))}
      {fonts && pictures && (
        <div className="flex flex-wrap items-center gap-1 text-xs text-ink-soft" role="group" aria-label="그림 모양 바꾸기">
          <span>그림 모양</span>
          <button type="button" className="btn btn-ghost !px-2 !py-0.5 text-xs" onClick={() => change({ tone: (look.tone + 1) % TONES.length })}>
            🎨 다른 색 ({TONES[look.tone].name})
          </button>
          {coverArt && (
            <>
              <button type="button" className="btn btn-ghost !px-2 !py-0.5 text-xs" onClick={() => change({ form: (look.form + 1) % FORMS.length })}>
                📐 다른 배치 ({FORMS[look.form]})
              </button>
              <label className="flex items-center gap-1">
                🖼 표지 그림
                <select
                  className="rounded-lg border-2 border-[#cfeedd] bg-white px-1 py-0.5 text-xs"
                  value={look.art ?? coverArt}
                  onChange={(e) => change({ art: ART_NAMES.find((a) => a === e.target.value) ?? null })}
                >
                  {ART_NAMES.map((a) => (
                    <option key={a}>{a}</option>
                  ))}
                </select>
              </label>
            </>
          )}
        </div>
      )}
      {waiting ? (
        <p className="px-2 py-1 text-sm text-ink-soft">🎨 그림을 그리고 있어요…</p>
      ) : (
        steps.map((s, i) =>
          s.kind === "image" ? (
            <div key={i} className="flex flex-col gap-1">
              <CopyRow name={nameOf(s, i)} preview={s.card.caption} count="" copied={copied.includes(i)} onCopy={() => copy(i)}>
                <button
                  type="button"
                  className="btn btn-ghost shrink-0 !px-2 !py-0.5 text-xs"
                  title="그림 파일(.png)로 저장"
                  aria-label={`그림 ${s.n} 파일로 저장`}
                  onClick={() => save(s)}
                >
                  ⬇️
                </button>
              </CopyRow>
              {fonts && <Picture card={s.card} look={look} fonts={fonts} />}
              {s.warnings.map((w) => (
                <p key={w} className="break-words px-2 text-xs text-[#a86a10]">
                  👀 {w}
                </p>
              ))}
            </div>
          ) : (
            <CopyRow
              key={i}
              name={nameOf(s, i)}
              preview={s.kind === "title" ? s.text : s.start}
              count={`${charCount(s.kind === "title" ? s.text : s.plain)}자`}
              copied={copied.includes(i)}
              hint={s.kind === "text" ? "소제목·굵게·목록·표·인용·링크를 살려서 복사해요(다른 꾸밈과 HTML은 글자로)" : undefined}
              onCopy={() => copy(i)}
            />
          ),
        )
      )}
      {!waiting && pictures && (
        <button type="button" className="btn btn-primary !py-1 text-sm" onClick={() => {
          if (next < 0) setCopied([]);
          copy(Math.max(0, next));
        }}>
          {next < 0 ? "다 복사했어요 · 처음부터 다시" : `다음 것 복사: ${nameOf(steps[next], next)}`}
        </button>
      )}
      {fonts && !fonts.ours && pictures && <p className="text-xs text-ink-soft">앱 글꼴을 받지 못해 그림의 글씨가 조금 달라요.</p>}
      {tags && (
        <p className="break-words text-xs text-ink-soft">
          🏷️ 글 끝에 태그 {tags.split(" ").length}개가 붙고, 네이버가 발행 창의 태그로 옮겨 줘요: {tags}
        </p>
      )}
      <p className={`text-sm empty:hidden ${note?.bad ? "text-[#d14b4b]" : "text-ink-soft"}`} role="status">
        {note?.line ?? ""}
      </p>
    </div>
  );
}

const lookKey = (run: number) => `auco:card-look:${run}`;

/** The look the owner chose for this run in this browser. */
function keptLook(run: number): Look | null {
  try {
    return readLook(localStorage.getItem(lookKey(run)));
  } catch {
    return null;
  }
}

function keepLook(run: number, look: Look) {
  try {
    localStorage.setItem(lookKey(run), JSON.stringify(look));
  } catch {
    // only for next time: the picture has changed anyway
  }
}

/** `text`: all the letters the pictures may need ("" no pictures). */
function useCardFonts(text: string): CardFonts | null {
  const [fonts, setFonts] = useState<CardFonts | null>(null);
  useEffect(() => {
    if (!text) return;
    let live = true;
    loadCardFonts(text).then((f) => live && setFonts(f));
    return () => {
      live = false;
    };
  }, [text]);
  return fonts;
}

/** The picture as it will be copied (click: larger). */
function Picture({ card, look, fonts }: { card: Card; look: Look; fonts: CardFonts }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [large, setLarge] = useState(false);
  const layout: Layout = useMemo(() => layoutCard(card, look, fonts.measure), [card, look, fonts]);
  useEffect(() => {
    if (ref.current && layout.problem === null) drawCard(ref.current, layout, fonts);
  }, [layout, fonts]);
  if (layout.problem !== null) return null;
  return (
    <button
      type="button"
      className={`self-start rounded-lg ${large ? "w-full max-w-md" : "w-32"}`}
      title={large ? "작게 보기" : "크게 보기"}
      aria-label={`그림 ${large ? "작게" : "크게"} 보기: ${cardWords(card)}`}
      onClick={() => setLarge((v) => !v)}
    >
      <canvas ref={ref} width={CARD_WIDTH} height={layout.height} className="block h-auto w-full rounded-lg" />
    </button>
  );
}
