import type { Division, OfficeSummary } from "@/features/office";

export interface OfficeGroup {
  /** null: the teams that belong to no 🏢 division. */
  division: Division | null;
  offices: OfficeSummary[];
}

/** Offices for the header's office switcher, grouped by 🏢 division like the lobby (no-division teams last). */
export function groupOffices(offices: OfficeSummary[], divisions: Division[]): OfficeGroup[] {
  const known = new Set(divisions.map((d) => d.id));
  const groups: OfficeGroup[] = divisions
    .map((d) => ({ division: d, offices: offices.filter((o) => o.division_id === d.id) }))
    .filter((g) => g.offices.length > 0);
  const loose = offices.filter((o) => o.division_id == null || !known.has(o.division_id));
  if (loose.length > 0) groups.push({ division: null, offices: loose });
  return groups;
}
