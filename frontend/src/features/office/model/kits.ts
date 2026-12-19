import type { Kit } from "../types";

/** Limits checked again by the backend (office/domain/office.py). */
export const MAX_BRIEF = 1000;
export const DEFAULT_ICON = "🏠";
/** Same as the backend's kit folder names (kit/domain/kit.py). */
const MAX_FOLDER_NAME = 40;
const NOT_IN_FOLDER_NAMES = /[\\/:*?"<>|]/g;

/** "직원 2명 · 레시피 1개" */
export function kitSummary(kit: Pick<Kit, "roles" | "recipes">): string {
  return `직원 ${kit.roles.length}명 · 레시피 ${kit.recipes.length}개`;
}

/** What the folder name becomes for an office name, like the backend: path characters → "-", no dots/spaces at the ends. */
export function folderName(name: string): string {
  return name
    .replace(NOT_IN_FOLDER_NAMES, "-")
    .replace(/^[\s.]+|[\s.]+$/g, "")
    .slice(0, MAX_FOLDER_NAME)
    .replace(/[\s.]+$/g, "");
}

/**
 * The new folder the preview promises, for the name typed now: the kit's suggestion with its last part swapped for
 * the name (the backend adds -2, -3… if that one is taken). null: the kit uses the owner's own folder.
 */
export function suggestedFolder(kit: Pick<Kit, "folder" | "name">, name: string): string | null {
  if (!kit.folder) return null;
  const typed = folderName(name.trim() || kit.name);
  if (!typed) return kit.folder;
  const cut = kit.folder.lastIndexOf("/");
  return cut < 0 ? typed : `${kit.folder.slice(0, cut)}/${typed}`;
}
