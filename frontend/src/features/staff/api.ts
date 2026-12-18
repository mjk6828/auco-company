import { json, req } from "@/shared/api";
import type { Employee } from "./types";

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
