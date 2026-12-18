export const THEMES: Record<string, { name: string; floorA: string; floorB: string; wall: string; accent: string }> = {
  mint: { name: "민트", floorA: "#E4F5EC", floorB: "#D5EEE0", wall: "#9ED8BC", accent: "#3FAF7E" },
  peach: { name: "피치", floorA: "#FFF0E6", floorB: "#FFE3D3", wall: "#FFBFA0", accent: "#F08A5D" },
  lavender: { name: "라벤더", floorA: "#F1ECFB", floorB: "#E6DDF7", wall: "#C7B5EE", accent: "#8E6BD8" },
  sky: { name: "하늘", floorA: "#E8F4FD", floorB: "#D8EBFA", wall: "#A8D2F5", accent: "#3D8FD6" },
  lemon: { name: "레몬", floorA: "#FFF9E0", floorB: "#FFF2C2", wall: "#FFE07D", accent: "#D9A400" },
};

export const theme = (key: string) => THEMES[key] ?? THEMES.mint;
