import { json, req } from "@/shared/api";
import type {
  AccessKit,
  Division,
  FolderListing,
  Health,
  Kit,
  KitDoc,
  KitDraft,
  KitInstall,
  KitMade,
  Office,
  OfficeSummary,
} from "./types";

export const officeApi = {
  health: () => req<Health>("/api/health"),
  list: () => req<OfficeSummary[]>("/api/offices"),
  get: (id: number) => req<Office>(`/api/offices/${id}`),
  create: (body: { name: string; workdir: string; theme: string; icon?: string; brief?: string }) =>
    req<Office>("/api/offices", { method: "POST", body: json(body) }),
  remove: (id: number) => req<void>(`/api/offices/${id}`, { method: "DELETE" }),
  describe: (id: number, blurb: string) =>
    req<Office>(`/api/offices/${id}`, { method: "PATCH", body: json({ blurb }) }),
  /** 📋 the "내 일" card: icon, one-line goal (blurb), 일 메모 (brief). Left out: unchanged. */
  update: (id: number, body: { icon?: string; blurb?: string; brief?: string }) =>
    req<Office>(`/api/offices/${id}`, { method: "PATCH", body: json(body) }),
  /** 🎁 the example kits the app ships with. */
  kits: () => req<Kit[]>("/api/kits"),
  /** 🎁 만들기: office, employees and recipes at once (undone on failure). */
  installKit: (id: string, body: KitInstall) =>
    req<KitMade>(`/api/kits/${encodeURIComponent(id)}/install`, { method: "POST", body: json(body) }),
  /** ✨ 말로 만들기: a draft kit from one or two sentences (30s–3min; aborting stops claude). Nothing is made. */
  draftKit: (goal: string, signal?: AbortSignal) =>
    req<KitDraft>("/api/kits/draft", { method: "POST", body: json({ goal }), signal }),
  /** ✨ 만들기 for a draft the owner read and changed: checked like a kit file, undone on failure. */
  installDoc: (kit: KitDoc, body: KitInstall) =>
    req<KitMade>("/api/kits/install", { method: "POST", body: json({ ...body, kit }) }),
  /** 📋 the three 권한 묶음 an employee can have. */
  access: () => req<AccessKit[]>("/api/access"),
  /** 🏢 put an office in a division, or take it out (null). */
  move: (id: number, divisionId: number | null) =>
    req<Office>(`/api/offices/${id}/division`, { method: "PUT", body: json({ division_id: divisionId }) }),
  divisions: () => req<Division[]>("/api/divisions"),
  createDivision: (body: { name: string; emoji: string }) =>
    req<Division>("/api/divisions", { method: "POST", body: json(body) }),
  updateDivision: (id: number, body: { name?: string; emoji?: string; head_office_id?: number | null }) =>
    req<Division>(`/api/divisions/${id}`, { method: "PATCH", body: json(body) }),
  removeDivision: (id: number) => req<void>(`/api/divisions/${id}`, { method: "DELETE" }),
  folders: (path: string | null, hidden: boolean) => {
    const q = new URLSearchParams({ hidden: String(hidden) });
    if (path) q.set("path", path);
    return req<FolderListing>(`/api/folders?${q}`);
  },
};
