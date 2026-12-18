"use client";

import { useEffect, useState } from "react";
import { skillApi } from "../api";
import type { Skill, SkillDetail } from "../types";

/**
 * One skill's files and SKILL.md for the review card. Reloads when the skill's versions change
 * (`skill.content_hash` or the waiting update), which the list hook learns about live.
 * Mount with `key={skill.id}` so switching skills starts fresh.
 */
export function useSkillDetail(skill: Skill) {
  const version = `${skill.content_hash}:${skill.update?.content_hash ?? ""}`;
  const [state, setState] = useState<{ version: string; detail: SkillDetail | null; error: string | null }>({
    version: "",
    detail: null,
    error: null,
  });

  useEffect(() => {
    let stale = false;
    skillApi.get(skill.id).then(
      (detail) => !stale && setState({ version, detail, error: null }),
      (err: Error) => !stale && setState({ version, detail: null, error: err.message }),
    );
    return () => {
      stale = true;
    };
  }, [skill.id, version]);

  const loading = state.version !== version;
  // never show the previous version while the new one loads: the owner would approve what they did not read
  return { detail: loading ? null : state.detail, error: loading ? null : state.error, loading };
}
