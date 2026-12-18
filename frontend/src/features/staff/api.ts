import { json, req } from "@/shared/api";
import type { Employee } from "./types";

export const staffApi = {
  list: (officeId: number) => req<Employee[]>(`/api/offices/${officeId}/employees`),
  hire: (officeId: number, body: Partial<Employee>) =>
    req<Employee>(`/api/offices/${officeId}/employees`, { method: "POST", body: json(body) }),
  update: (id: number, body: Partial<Employee>) =>
    req<Employee>(`/api/employees/${id}`, { method: "PATCH", body: json(body) }),
  fire: (id: number) => req<void>(`/api/employees/${id}`, { method: "DELETE" }),
};
