import type { ArtName } from "./blogCard";

/** 🎨 the drawings of a cover card, all our own: things made of a few paths on a green hill (1080 × 560). */
export interface Stroke {
  d: string;
  fill?: string;
  /** Line color ("" none; left out: ink). */
  line?: string;
  width?: number;
}

const circle = (x: number, y: number, r: number) => `M${x - r} ${y}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0z`;

const coin = (x: number, y: number): Stroke[] => [
  { d: circle(x, y + 10, 58), fill: "#d99a2b", line: "" },
  { d: circle(x, y, 58), fill: "#ffd05c", width: 6 },
  { d: circle(x, y, 41), line: "#e8ad35", width: 5 },
  { d: `M${x - 20} ${y - 16}l10 32l10 -26l10 26l10 -32M${x - 25} ${y}h50`, line: "#7a4a12", width: 5 },
];

/** Each around its own middle bottom (0, 0). */
const THINGS = {
  coins: [...coin(-62, -62), ...coin(62, -62), ...coin(0, -150)],
  coin: coin(0, -62),
  clock: [
    { d: circle(0, -112, 112), fill: "#ffffff" },
    { d: "M0 -112v-68M0 -112l46 30", width: 10 },
    { d: "M0 -210v12M0 -26v12M-98 -112h12M86 -112h12" },
  ],
  store: [
    { d: "M-190 -230h380v230h-380z", fill: "#fffdf6" },
    { d: "M-210 -230l34 -86h352l34 86z", fill: "#ff9d8a" },
    { d: "M-100 -316l-14 86M0 -316v86M100 -316l14 86" },
    { d: "M-150 -180h140v110h-140z", fill: "#bfe3ff" },
    { d: "M-135 -88l50 -70", line: "#ffffff" },
    { d: "M40 -180h100v180h-100z", fill: "#ffd9a8" },
    { d: circle(122, -84, 5), fill: "#3d3a50" },
  ],
  house: [
    { d: "M90 -330v-70h44v110z", fill: "#ffd9a8" },
    { d: "M-160 -220h320v220h-320z", fill: "#fffdf6" },
    { d: "M-205 -210l205 -165l205 165z", fill: "#ff9d8a" },
    { d: "M-35 -120h70v120h-70z", fill: "#ffd9a8" },
    { d: "M-125 -160h64v64h-64zM61 -160h64v64h-64z", fill: "#bfe3ff" },
    { d: "M-93 -160v64M-125 -128h64M93 -160v64M61 -128h64", width: 5 },
  ],
  tree: [
    { d: "M-14 -110h28v110h-28z", fill: "#c98f5a" },
    { d: "M0 -290c60 0 92 40 84 88c22 48 -22 92 -84 92s-106 -44 -84 -92c-8 -48 24 -88 84 -88z", fill: "#7ccba2" },
  ],
  calendar: [
    { d: "M-160 -300h320v300h-320z", fill: "#ffffff" },
    { d: "M-160 -300h320v74h-320z", fill: "#ff9d8a" },
    { d: "M-90 -330v56M90 -330v56", width: 12 },
    { d: "M-115 -185h36v36h-36zM-43 -185h36v36h-36zM29 -185h36v36h-36zM-115 -115h36v36h-36zM-43 -115h36v36h-36zM29 -115h36v36h-36z", fill: "#d5d9ff", width: 4 },
    { d: "M96 -95l18 20l36 -48", line: "#1f7a55", width: 12 },
  ],
  paper: [
    { d: "M-130 -330h190l70 70v260h-260z", fill: "#ffffff" },
    { d: "M60 -330v70h70", fill: "#d5d9ff" },
    { d: "M-85 -250h100M-85 -200h170M-85 -150h170M-85 -100h110", line: "#b9b6cc" },
    { d: circle(75, -60, 34), fill: "#ff9d8a", width: 5 },
  ],
  pencil: [
    { d: "M-22 -230h44v170l-22 60l-22 -60z", fill: "#ffd05c" },
    { d: "M-22 -230h44v-34h-44z", fill: "#ff9d8a" },
    { d: "M-22 -60h44" },
  ],
  globe: [
    { d: circle(0, -160, 160), fill: "#bfe3ff" },
    { d: "M-120 -240c30 -30 90 -36 96 0c4 32 -40 30 -44 62c-6 30 -52 20 -74 -8zM20 -130c40 -22 96 -8 92 30c-6 36 -46 74 -70 66c-26 -10 -46 -80 -22 -96zM40 -290c26 -4 62 20 70 44c-20 14 -66 4 -76 -14z", fill: "#7ccba2", width: 5 },
  ],
  box: [
    { d: "M-95 -140h190v140h-190z", fill: "#e8b987" },
    { d: "M-18 -140h36v54h-36z", fill: "#fff3d6", width: 5 },
    { d: "M35 -34h36", width: 6 },
  ],
  bulb: [
    { d: "M-45 -95h90v70h-90z", fill: "#d5d9ff" },
    { d: "M-45 -60h90M-24 -25h48" },
    { d: "M-45 -95c0 -50 -65 -70 -65 -145a110 110 0 0 1 220 0c0 75 -65 95 -65 145z", fill: "#ffd05c" },
    { d: "M-28 -95v-80l28 24l28 -24v80", line: "#7a4a12", width: 6 },
    { d: "M-165 -245h-34M165 -245h34M-128 -352l-24 -22M128 -352l24 -22" },
  ],
  bubble: [
    { d: "M-150 -260h300a30 30 0 0 1 30 30v110a30 30 0 0 1 -30 30h-190l-70 62v-62h-40a30 30 0 0 1 -30 -30v-110a30 30 0 0 1 30 -30z", fill: "#ffffff" },
    { d: "M-110 -200h220M-110 -150h140", line: "#b9b6cc" },
  ],
} satisfies Record<string, Stroke[]>;

export const HILL: Stroke = { d: "M0 480C260 415 820 415 1080 480V560H0z", fill: "#a9dcc0", line: "" };

/** What stands on the hill: the thing, where its bottom middle is, and its size. */
export const SCENES: Record<ArtName, [keyof typeof THINGS, number, number, number][]> = {
  돈: [["clock", 300, 485, 1.15], ["coins", 690, 500, 1.3], ["coin", 915, 505, 0.9]],
  집: [["house", 390, 490, 1], ["tree", 720, 485, 1.05], ["tree", 880, 495, 0.7]],
  가게: [["store", 360, 490, 1.05], ["coins", 760, 500, 1.1]],
  달력: [["calendar", 350, 490, 1.1], ["clock", 760, 490, 1.1]],
  서류: [["paper", 390, 495, 1.05], ["pencil", 640, 495, 1.15], ["coin", 820, 500, 1]],
  지구: [["globe", 380, 490, 1.1], ["box", 760, 500, 1.2]],
  기본: [["bulb", 330, 495, 1], ["bubble", 745, 470, 1.1]],
};

export function thing(name: keyof typeof THINGS): Stroke[] {
  return THINGS[name];
}
