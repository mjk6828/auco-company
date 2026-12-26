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
    { d: "M90 -400h44v160h-44z", fill: "#ffd9a8" },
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
  chip: [
    { d: "M-75 -330v320M-25 -330v320M25 -330v320M75 -330v320M-160 -245h320M-160 -195h320M-160 -145h320M-160 -95h320", width: 14 },
    { d: "M-104 -290h208a16 16 0 0 1 16 16v208a16 16 0 0 1 -16 16h-208a16 16 0 0 1 -16 -16v-208a16 16 0 0 1 16 -16z", fill: "#7ccba2" },
    { d: "M-62 -232h124v124h-124z", fill: "#fff3d6" },
    { d: "M-30 -190h60M-30 -150h36", line: "#b9b6cc" },
    { d: circle(-90, -260, 6), fill: "#3d3a50", line: "" },
  ],
  rocket: [
    { d: "M-44 -96c-14 40 10 56 44 96c34 -40 58 -56 44 -96z", fill: "#ffd05c" },
    { d: "M-84 -220l-62 84v72l70 -46zM84 -220l62 84v72l-70 -46z", fill: "#ff9d8a" },
    { d: "M0 -420c66 58 92 130 92 206c0 44 -8 80 -20 118h-144c-12 -38 -20 -74 -20 -118c0 -76 26 -148 92 -206z", fill: "#ffffff" },
    { d: "M0 -420c32 28 54 60 69 94h-138c15 -34 37 -66 69 -94z", fill: "#ff9d8a" },
    { d: circle(0, -232, 38), fill: "#bfe3ff" },
    { d: "M-40 -140h80", line: "#b9b6cc" },
  ],
  car: [
    { d: "M-215 -58v-66c0 -24 16 -36 40 -40l58 -10l48 -72c8 -12 20 -18 34 -18h104c16 0 28 6 36 18l46 72l32 8c22 6 32 20 32 42v66z", fill: "#ff9d8a" },
    { d: "M-88 -174l38 -56c4 -6 10 -8 16 -8h32v64zM24 -238h42c8 0 14 4 18 10l34 54h-94z", fill: "#bfe3ff" },
    { d: "M-24 -140h30M54 -140h30", width: 6 },
    { d: "M-215 -112h26M189 -112h26", line: "#ffd05c", width: 14 },
    { d: circle(-118, -50, 48), fill: "#3d3a50" },
    { d: circle(118, -50, 48), fill: "#3d3a50" },
    { d: circle(-118, -50, 20), fill: "#ffffff", line: "" },
    { d: circle(118, -50, 20), fill: "#ffffff", line: "" },
  ],
  hospital: [
    { d: "M-190 -200h380v200h-380z", fill: "#fffdf6" },
    { d: "M-100 -320h200v320h-200z", fill: "#ffffff" },
    { d: circle(0, -238, 50), fill: "#ffffff", line: "#ff9d8a" },
    { d: "M-11 -270h22v21h21v22h-21v21h-22v-21h-21v-22h21z", fill: "#ff9d8a", line: "" },
    { d: "M-42 -120h84v120h-84zM0 -120v120", fill: "#bfe3ff" },
    { d: "M-168 -150h44v44h-44zM124 -150h44v44h-44zM-168 -78h44v44h-44zM124 -78h44v44h-44z", fill: "#bfe3ff", width: 5 },
  ],
  phone: [
    { d: "M-72 -350h144a28 28 0 0 1 28 28v294a28 28 0 0 1 -28 28h-144a28 28 0 0 1 -28 -28v-294a28 28 0 0 1 28 -28z", fill: "#d5d9ff" },
    { d: "M-76 -304h152v244h-152z", fill: "#ffffff", width: 5 },
    { d: "M-22 -327h44M-18 -30h36" },
    { d: "M-54 -282h44v44h-44z", fill: "#ff9d8a", width: 5 },
    { d: "M10 -282h44v44h-44z", fill: "#ffd05c", width: 5 },
    { d: "M-54 -216h44v44h-44z", fill: "#7ccba2", width: 5 },
    { d: "M10 -216h44v44h-44z", fill: "#bfe3ff", width: 5 },
    { d: "M-54 -138h108M-54 -104h70", line: "#b9b6cc" },
  ],
  robot: [
    { d: "M0 -322v-46", width: 9 },
    { d: circle(0, -384, 18), fill: "#ffd05c" },
    { d: "M-80 -110h160l22 110h-204z", fill: "#d5d9ff" },
    { d: "M-158 -250h36v76h-36zM122 -250h36v76h-36z", fill: "#ff9d8a" },
    { d: "M-92 -322h184a34 34 0 0 1 34 34v150a34 34 0 0 1 -34 34h-184a34 34 0 0 1 -34 -34v-150a34 34 0 0 1 34 -34z", fill: "#ffffff" },
    { d: "M-78 -276h156a18 18 0 0 1 18 18v82a18 18 0 0 1 -18 18h-156a18 18 0 0 1 -18 -18v-82a18 18 0 0 1 18 -18z", fill: "#bfe3ff", width: 5 },
    { d: `${circle(-42, -224, 11)}${circle(42, -224, 11)}`, fill: "#3d3a50", line: "" },
    { d: "M-22 -196c12 14 32 14 44 0" },
    { d: circle(0, -52, 20), fill: "#ffd05c", width: 5 },
  ],
  chart: [
    { d: "M-120 -40l-24 40M120 -40l24 40" },
    { d: "M-190 -330h380v290h-380z", fill: "#ffffff" },
    { d: "M-140 -84v-104h50v104zM-60 -84v-70h50v70zM20 -84v-124h50v124zM100 -84v-92h50v92z", fill: "#d5d9ff", width: 5 },
    { d: "M-160 -84h320", width: 6 },
    // no arrow and no way up or down: a drawing must not say where a price goes
    { d: "M-116 -262l80 32l80 -48l80 36", line: "#ff9d8a", width: 10 },
  ],
  bank: [
    { d: "M-196 -36h392v36h-392z", fill: "#d5d9ff" },
    { d: "M-170 -206h340v170h-340z", fill: "#fffdf6" },
    { d: "M-146 -206h44v170h-44zM-62 -206h44v170h-44zM18 -206h44v170h-44zM102 -206h44v170h-44z", fill: "#ffffff" },
    { d: "M-196 -244h392v38h-392z", fill: "#d5d9ff" },
    { d: "M-206 -244l206 -116l206 116z", fill: "#fff3d6" },
    { d: circle(0, -288, 26), fill: "#ffd05c", width: 5 },
  ],
} satisfies Record<string, Stroke[]>;

export type ThingName = keyof typeof THINGS;

/** The hill of a scene (1080 × 560); its color comes with the card's. */
export const HILL = "M0 480C260 415 820 415 1080 480V560H0z";

/** What stands on the hill: the thing, where its bottom middle is, and its size. The first one stands alone in the covers with one drawing. */
export const SCENES: Record<ArtName, [ThingName, number, number, number][]> = {
  돈: [["coins", 690, 500, 1.3], ["coin", 915, 505, 0.9], ["clock", 300, 485, 1.15]],
  집: [["house", 390, 490, 1], ["tree", 720, 485, 1.05], ["tree", 880, 495, 0.7]],
  가게: [["store", 360, 490, 1.05], ["coins", 760, 500, 1.1]],
  달력: [["calendar", 350, 490, 1.1], ["clock", 760, 490, 1.1]],
  서류: [["paper", 390, 495, 1.05], ["pencil", 640, 495, 1.15], ["coin", 820, 500, 1]],
  지구: [["globe", 380, 490, 1.1], ["box", 760, 500, 1.2]],
  반도체: [["chip", 350, 500, 1.1], ["phone", 740, 500, 1]],
  로켓: [["rocket", 370, 490, 0.95], ["globe", 760, 495, 0.95]],
  자동차: [["car", 420, 500, 1.2], ["tree", 830, 490, 1.05]],
  병원: [["hospital", 400, 490, 1.1], ["tree", 790, 490, 1], ["tree", 930, 500, 0.65]],
  스마트폰: [["phone", 330, 495, 1.05], ["bubble", 730, 470, 1.1]],
  AI: [["robot", 340, 495, 0.95], ["bubble", 750, 470, 1.1]],
  그래프: [["chart", 380, 495, 1.1], ["coins", 800, 500, 1.1]],
  은행: [["bank", 390, 490, 1.05], ["coins", 800, 500, 1.1]],
  기본: [["bulb", 330, 495, 1], ["bubble", 745, 470, 1.1]],
};

/** About how wide and high each drawing is that can stand alone. */
export const SIZES: Partial<Record<ThingName, [number, number]>> = {
  coins: [250, 215],
  house: [415, 405],
  store: [425, 320],
  calendar: [325, 335],
  paper: [265, 335],
  globe: [325, 325],
  chip: [325, 335],
  rocket: [300, 425],
  car: [435, 270],
  hospital: [385, 325],
  phone: [205, 355],
  robot: [325, 405],
  chart: [385, 335],
  bank: [415, 365],
  bulb: [405, 380],
};

export function thing(name: ThingName): Stroke[] {
  return THINGS[name];
}
