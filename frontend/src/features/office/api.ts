import { json, req } from "@/shared/api";
import type { FolderListing, Health, Office, OfficeSummary } from "./types";

export const officeApi = {
  health: () => req<Health>("/api/health"),
  list: () => req<OfficeSummary[]>("/api/offices"),
  get: (id: number) => req<Office>(`/api/offices/${id}`),
  create: (body: { name: string; workdir: string; theme: string }) =>
    req<Office>("/api/offices", { method: "POST", body: json(body) }),
  remove: (id: number) => req<void>(`/api/offices/${id}`, { method: "DELETE" }),
  folders: (path: string | null, hidden: boolean) => {
    const q = new URLSearchParams({ hidden: String(hidden) });
    if (path) q.set("path", path);
    return req<FolderListing>(`/api/folders?${q}`);
  },
};
