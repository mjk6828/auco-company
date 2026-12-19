import { json, req } from "@/shared/api";
import type { Relay, RelayDetail, RelayDraft } from "./types";

export const relayApi = {
  list: (officeId: number) => req<Relay[]>(`/api/offices/${officeId}/relays`),
  /** 🏃 출발: the first step is queued right away. */
  start: (officeId: number, draft: RelayDraft) =>
    req<Relay>(`/api/offices/${officeId}/relays`, { method: "POST", body: json(draft) }),
  detail: (id: number) => req<RelayDetail>(`/api/relays/${id}`),
  /** ▶ 넘기기 (after the owner looked at the step's result). */
  handOff: (id: number) => req<Relay>(`/api/relays/${id}/hand-off`, { method: "POST" }),
  /** 🔁 이 단계부터 다시. */
  retry: (id: number) => req<Relay>(`/api/relays/${id}/retry`, { method: "POST" }),
  /** ■ 그만하기. */
  cancel: (id: number) => req<Relay>(`/api/relays/${id}/cancel`, { method: "POST" }),
};
