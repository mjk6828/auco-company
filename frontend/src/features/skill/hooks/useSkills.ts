"use client";

import { useEffect, useRef, useState } from "react";
import { useLive, useLiveStatus } from "@/shared/live";
import { skillApi } from "../api";
import { applySkill, mergeSnapshot } from "../model/library";
import type { Skill, SkillLiveMessage } from "../types";

/** The skill library: first load, live updates, and a re-sync after reconnecting. */
export function useSkills() {
  const [skills, setSkills] = useState<Skill[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const online = useLiveStatus();
  // live changes that arrive while a GET is in flight, re-applied on top of its (older) snapshot
  const during = useRef<{ changed: Skill[]; removed: Set<number> } | null>(null);

  useEffect(() => {
    if (!online) return;
    let stale = false;
    during.current = { changed: [], removed: new Set() };
    skillApi.list().then(
      (snapshot) => {
        if (stale) return;
        const live = during.current ?? { changed: [], removed: new Set<number>() };
        during.current = null;
        setSkills(mergeSnapshot(snapshot, live.changed, live.removed));
        setError(null);
      },
      (err: Error) => {
        if (stale) return;
        during.current = null;
        setError(err.message);
      },
    );
    return () => {
      stale = true;
    };
  }, [online]);

  useLive<SkillLiveMessage>((m) => {
    if (m.type === "skill") {
      during.current?.changed.push(m.skill);
      setSkills((list) => (list ? applySkill(list, m.skill) : list));
    } else if (m.type === "skill_removed") {
      during.current?.removed.add(m.skill_id);
      setSkills((list) => (list ? list.filter((s) => s.id !== m.skill_id) : list));
    }
  });

  /** Show a change right away (the live message confirms it). */
  function changed(skill: Skill) {
    setSkills((list) => (list ? applySkill(list, skill) : [skill]));
  }

  function removed(id: number) {
    setSkills((list) => (list ? list.filter((s) => s.id !== id) : list));
  }

  return { skills, error, changed, removed };
}
