import { describe, expect, it } from "vitest";
import { folderName, kitSummary, publishChip, suggestedFolder } from "./kits";

const kit = { name: "유튜브 영상 기획", folder: "/Users/me/auco-company/유튜브 영상 기획" };

describe("kitSummary", () => {
  it("counts employees and recipes", () => {
    expect(kitSummary({ roles: [{}, {}] as never, recipes: [{}] as never })).toBe("직원 2명 · 레시피 1개");
  });
});

describe("folderName", () => {
  it("replaces path characters and trims dots and spaces", () => {
    expect(folderName(" ../a/b:c. ")).toBe("-a-b-c");
    expect(folderName("캠핑 블로그")).toBe("캠핑 블로그");
  });
  it("keeps 40 characters", () => {
    expect(folderName("가".repeat(50))).toHaveLength(40);
  });
});

describe("suggestedFolder", () => {
  it("is the kit's folder for its own name", () => {
    expect(suggestedFolder(kit, "")).toBe(kit.folder);
    expect(suggestedFolder(kit, "유튜브 영상 기획")).toBe(kit.folder);
  });
  it("follows a changed name", () => {
    expect(suggestedFolder(kit, "캠핑/영상")).toBe("/Users/me/auco-company/캠핑-영상");
  });
  it("is null for kits that use the owner's own folder", () => {
    expect(suggestedFolder({ name: "개발", folder: null }, "x")).toBeNull();
  });
});

describe("publishChip", () => {
  it("marks a recipe made to publish after the owner checks it", () => {
    expect(publishChip({ publish: "confirm" })?.label).toBe("📤 확인 후 PR");
    expect(publishChip({ publish: "ready" })).toBeNull();
    expect(publishChip({})).toBeNull();
  });
});
