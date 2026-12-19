import { json, req } from "@/shared/api";
import type { Employee, RoleCard, RoleCardInput, RoleDraft } from "./types";

export const staffApi = {
  list: (officeId: number) => req<Employee[]>(`/api/offices/${officeId}/employees`),
  hire: (officeId: number, body: Partial<Employee>) =>
    req<Employee>(`/api/offices/${officeId}/employees`, { method: "POST", body: json(body) }),
  update: (id: number, body: Partial<Employee>) =>
    req<Employee>(`/api/employees/${id}`, { method: "PATCH", body: json(body) }),
  fire: (id: number) => req<void>(`/api/employees/${id}`, { method: "DELETE" }),
  /** 👑 Make them the lead (the office's previous lead steps down), or step down. */
  lead: (id: number, lead: boolean) =>
    req<Employee>(`/api/employees/${id}/lead`, { method: "POST", body: json({ lead }) }),
};

export const roleApi = {
  /** Built-in roles first, then the owner's cards. */
  list: () => req<RoleCard[]>("/api/roles"),
  create: (body: RoleCardInput) => req<RoleCard>("/api/roles", { method: "POST", body: json(body) }),
  update: (id: number, body: Partial<RoleCardInput>) =>
    req<RoleCard>(`/api/roles/${id}`, { method: "PATCH", body: json(body) }),
  remove: (id: number) => req<void>(`/api/roles/${id}`, { method: "DELETE" }),
  /** ✨ AI로 채우기. Aborting the signal stops the claude run on the server too. */
  draft: (name: string, about: string, signal?: AbortSignal) =>
    req<RoleDraft>("/api/roles/draft", { method: "POST", body: json({ name, about }), signal }),
};
