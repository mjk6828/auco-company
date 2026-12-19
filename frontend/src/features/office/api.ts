import { json, req } from "@/shared/api";
import type { Division, FolderListing, Health, Office, OfficeSummary } from "./types";

export const officeApi = {
  health: () => req<Health>("/api/health"),
  list: () => req<OfficeSummary[]>("/api/offices"),
  get: (id: number) => req<Office>(`/api/offices/${id}`),
  create: (body: { name: string; workdir: string; theme: string }) =>
    req<Office>("/api/offices", { method: "POST", body: json(body) }),
  remove: (id: number) => req<void>(`/api/offices/${id}`, { method: "DELETE" }),
  describe: (id: number, blurb: string) =>
    req<Office>(`/api/offices/${id}`, { method: "PATCH", body: json({ blurb }) }),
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
