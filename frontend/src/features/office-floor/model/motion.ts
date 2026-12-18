// "연출 줄이기": the owner's choice wins; without one, follow the OS "reduce motion" setting.

export type MotionChoice = "full" | "less" | null;

export const MOTION_KEY = "auco.motion";

export function parseChoice(raw: string | null): MotionChoice {
  return raw === "full" || raw === "less" ? raw : null;
}

export function lessMotion(choice: MotionChoice, osPrefersLess: boolean): boolean {
  return choice ? choice === "less" : osPrefersLess;
}
