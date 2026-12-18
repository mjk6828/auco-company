"use client";

import { useSyncExternalStore } from "react";
import { MOTION_KEY, type MotionChoice, lessMotion, parseChoice } from "../model/motion";

const QUERY = "(prefers-reduced-motion: reduce)";
const CHANGED = "auco-motion-changed";

function subscribe(fn: () => void) {
  const mq = window.matchMedia(QUERY);
  mq.addEventListener("change", fn);
  window.addEventListener(CHANGED, fn);
  window.addEventListener("storage", fn); // another tab
  return () => {
    mq.removeEventListener("change", fn);
    window.removeEventListener(CHANGED, fn);
    window.removeEventListener("storage", fn);
  };
}

// when storage is blocked the choice still holds until the page is reloaded
let memoryChoice: MotionChoice = null;

function readChoice(): MotionChoice {
  try {
    return parseChoice(localStorage.getItem(MOTION_KEY)) ?? memoryChoice;
  } catch {
    return memoryChoice; // storage blocked
  }
}

/** Whether the office should play with less motion, and a toggle that remembers the owner's choice. */
export function useLessMotion(): [boolean, () => void] {
  const less = useSyncExternalStore(
    subscribe,
    () => lessMotion(readChoice(), window.matchMedia(QUERY).matches),
    () => false,
  );
  function toggle() {
    memoryChoice = less ? "full" : "less";
    try {
      localStorage.setItem(MOTION_KEY, memoryChoice);
    } catch {}
    window.dispatchEvent(new Event(CHANGED));
  }
  return [less, toggle];
}
