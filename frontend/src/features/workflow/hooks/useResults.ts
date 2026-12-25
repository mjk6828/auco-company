"use client";

import { useEffect, useRef, useState } from "react";
import { useLive, useLiveStatus } from "@/shared/live";
import { workflowApi } from "../api";
import { addResults, firstAgain, shelfAfter } from "../model/shelf";
import type { ResultItem, WorkflowLiveMessage } from "../types";

const TYPING_MS = 250;

/** 🎁 The office's finished results that match `query`: the first page, 더 보기, and live changes. */
export function useResults(officeId: number, query: string) {
  const q = query.trim();
  /** `q`: the search these items answer (null: none came yet). */
  const [shelf, setShelf] = useState<{ q: string | null; items: ResultItem[]; next: number | null }>({
    q: null,
    items: [],
    next: null,
  });
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const online = useLiveStatus();
  const seq = useRef(0); // answers to an earlier search are dropped
  const [again, setAgain] = useState(0); // a run finished: look at the first page again

  useEffect(() => {
    if (!online) return;
    const mine = ++seq.current;
    const timer = setTimeout(() => {
      workflowApi.results(officeId, q).then(
        (page) => {
          if (mine !== seq.current) return;
          setError(null);
          setAdding(false);
          // the same search: new lines join what 더 보기 already brought
          setShelf((s) => ({ q, ...(s.q === q ? firstAgain(s, page) : page) }));
        },
        (err: Error) => {
          if (mine !== seq.current) return;
          setAdding(false);
          setError(err.message);
          setShelf((s) => (s.q === q ? s : { q, items: [], next: null })); // never another search's lines
        },
      );
    }, TYPING_MS);
    return () => clearTimeout(timer);
  }, [online, officeId, q, again]);

  function more() {
    if (adding || shelf.next === null || shelf.q !== q) return;
    const mine = seq.current;
    setAdding(true);
    workflowApi.results(officeId, q, shelf.next).then(
      (page) => {
        if (mine !== seq.current) return;
        setAdding(false);
        setError(null);
        setShelf((s) => ({ ...s, items: addResults(s.items, page.items), next: page.next }));
      },
      (err: Error) => {
        if (mine !== seq.current) return;
        setAdding(false);
        setError(err.message);
      },
    );
  }

  useLive<WorkflowLiveMessage>((m) => {
    if (m.type !== "run" || m.run.office_id !== officeId) return;
    const after = shelfAfter(shelf.items, m.run);
    if (after === "reload") setAgain((n) => n + 1);
    else if (after) setShelf((s) => ({ ...s, items: after }));
  });

  return { items: shelf.items, hasMore: shelf.next !== null, loading: shelf.q !== q, adding, error, more, retry: () => setAgain((n) => n + 1) };
}
