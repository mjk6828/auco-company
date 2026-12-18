import { json, req } from "@/shared/api";
import type { FetchResult, ImportResult, LocalSkill, Skill, SkillDetail, UpdateCheck } from "./types";

const base = "/api/skills";
const post = <T>(path: string, body?: unknown) =>
  req<T>(`${base}${path}`, { method: "POST", ...(body === undefined ? {} : { body: json(body) }) });

export const skillApi = {
  list: () => req<Skill[]>(base),
  get: (id: number) => req<SkillDetail>(`${base}/${id}`),
  /** Skills found in this computer's ~/.claude (user skills and installed plugins). */
  local: () => req<LocalSkill[]>(`${base}/local`),
  importLocal: (keys: string[]) => post<ImportResult>("/import-local", { keys }),
  /** Download an address once and list the skill folders inside (kept on the server for 10 minutes). */
  fetch: (url: string) => post<FetchResult>("/fetch", { url }),
  addFetched: (token: string, paths: string[]) =>
    post<ImportResult>(`/fetch/${encodeURIComponent(token)}/add`, { paths }),
  approve: (id: number) => post<Skill>(`/${id}/approve`),
  disable: (id: number) => post<Skill>(`/${id}/disable`),
  enable: (id: number) => post<Skill>(`/${id}/enable`),
  checkUpdate: (id: number) => post<UpdateCheck>(`/${id}/check-update`),
  acceptUpdate: (id: number) => post<Skill>(`/${id}/accept-update`),
  discardUpdate: (id: number) => post<Skill>(`/${id}/discard-update`),
  remove: (id: number) => req<void>(`${base}/${id}`, { method: "DELETE" }),
};
