"use client";

import { useEffect, useRef, useState } from "react";
import type { SkillLiveMessage } from "@/features/skill";
import { useLive, useLiveStatus } from "@/shared/live";
import { roleApi } from "../api";
import { applyRole, mergeRoleSnapshot, removeRole } from "../model/roles";
import type { RoleCard, StaffLiveMessage } from "../types";

/**
 * 📇 Roles to hire from: first load, live card changes, a re-sync after reconnecting, and a refetch when a skill
 * changes (recommended skills follow the library and built-in roles are matched by name on the server).
 */
export function useRoles() {
  const [roles, setRoles] = useState<RoleCard[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [skillsChanged, setSkillsChanged] = useState(0);
  const online = useLiveStatus();
  const during = useRef<{ changed: RoleCard[]; removed: Set<number> } | null>(null);
  const loaded = useRef(false);

  useEffect(() => {
    // the first load does not wait for the live connection (the hire dialog needs the roles); later ones re-sync
    if (!online && loaded.current) return;
    loaded.current = true;
    let stale = false;
    during.current = { changed: [], removed: new Set() };
    roleApi.list().then(
      (snapshot) => {
        if (stale) return;
        const live = during.current ?? { changed: [], removed: new Set<number>() };
        during.current = null;
        setRoles(mergeRoleSnapshot(snapshot, live.changed, live.removed));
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
  }, [online, skillsChanged]);

  useLive<StaffLiveMessage | SkillLiveMessage>((m) => {
    if (m.type === "role") {
      during.current?.changed.push(m.role);
      setRoles((list) => (list ? applyRole(list, m.role) : list));
    } else if (m.type === "role_removed") {
      during.current?.removed.add(m.role_id);
      setRoles((list) => (list ? removeRole(list, m.role_id) : list));
    } else if (m.type === "skill" || m.type === "skill_removed") {
      setSkillsChanged((n) => n + 1);
    }
  });

  /** Show a change right away (the live message confirms it). */
  function changed(role: RoleCard) {
    during.current?.changed.push(role); // a refetch in flight must not hide it
    setRoles((list) => (list ? applyRole(list, role) : list));
  }

  function removed(id: number) {
    during.current?.removed.add(id);
    setRoles((list) => (list ? removeRole(list, id) : list));
  }

  return { roles, error, changed, removed };
}
