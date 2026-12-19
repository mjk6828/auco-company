import type { Division, OfficeSummary } from "../types";

export const MAX_DIVISIONS = 10;
export const MAX_DIVISION_NAME = 20;
export const MAX_BLURB = 100;
export const DIVISION_EMOJIS = ["🏢", "🏬", "🏭", "🏫", "🧪", "🚀", "💼", "🌱", "⭐", "🎮"];

export interface DivisionGroup {
  /** null: the offices in no division. */
  division: Division | null;
  offices: OfficeSummary[];
}

/** The lobby, grouped: each division (in the order made) with its offices, then the ungrouped ones (if any). */
export function groupOffices(offices: OfficeSummary[], divisions: Division[]): DivisionGroup[] {
  const known = new Set(divisions.map((d) => d.id));
  const groups: DivisionGroup[] = divisions.map((d) => ({
    division: d,
    offices: offices.filter((o) => o.division_id === d.id),
  }));
  const loose = offices.filter((o) => o.division_id == null || !known.has(o.division_id));
  if (loose.length > 0 || divisions.length === 0) groups.push({ division: null, offices: loose });
  return groups;
}

/** "👑👑 본부장: 쇼핑몰팀 (쿠키)", or what is missing. */
export function headLabel(division: Division, offices: OfficeSummary[]): { text: string; warn: boolean } {
  const team = offices.find((o) => o.id === division.head_office_id);
  if (!team) return { text: "본부장 팀을 아직 안 정했어요", warn: true };
  const lead = team.employees.find((e) => e.is_lead);
  if (!lead) return { text: `${team.name}에 👑 팀장이 없어요`, warn: true };
  return { text: `${team.name} (${lead.name})`, warn: false };
}
