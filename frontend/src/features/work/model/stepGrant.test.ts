import { describe, expect, it } from "vitest";
import { allStepsButtonText, isJoinedCommand, stepButtonText, stepRemember } from "./stepGrant";

describe("🔑 remembering on a recipe step", () => {
  it("takes the backend's word", () => {
    const step = { node: "n3", name: "3. 토리", offer: { grant: "@git-save", label: "📝 git 새 브랜치에 기록" } };
    const r = stepRemember({ tool: "Bash", detail: "git add a", step });
    expect(r).toEqual({ kind: "bundle", grant: "@git-save", label: "📝 git 새 브랜치에 기록", step: "이 레시피의 '3. 토리' 단계", all: false });
    expect(allStepsButtonText(r!)).toBeNull();
    expect(stepButtonText(r as never)).toBe("✅ 허용하고, 이 레시피의 '3. 토리' 단계에서는 늘 📝 git 새 브랜치에 기록");
    const rule = stepRemember({ tool: "Bash", detail: "npm test", step: { ...step, name: "", offer: { grant: "Bash(npm test)" } } });
    expect(stepButtonText(rule as never)).toBe("✅ 허용하고, 이 단계에서는 이 명령 늘 허용");
  });

  it("offers every step only for what the backend says may be", () => {
    const offer = { grant: "@web-found", label: "🌐 찾은 페이지 읽기", all: true };
    const r = stepRemember({ tool: "WebFetch", detail: "https://a.com/1", step: { node: "n1", name: "1. 토리", offer } })!;
    expect(allStepsButtonText(r)).toBe("✅ 허용하고, 이 레시피의 모든 단계에서 늘 🌐 찾은 페이지 읽기");
    const site = stepRemember({ tool: "WebFetch", detail: "https://a.com/2", step: { node: "n1", name: "", offer: { grant: "WebFetch(domain:a.com)" } } })!;
    expect(allStepsButtonText(site)).toBeNull();
    expect(stepButtonText(site as never)).toBe("✅ 허용하고, 이 단계에서는 이 사이트 늘 허용");
  });

  it("says nothing outside a recipe step or on older requests without a step", () => {
    expect(stepRemember({ tool: "Bash", detail: "ls", step: null })).toBeNull();
    expect(stepRemember({ tool: "Bash", detail: "ls" })).toBeNull();
  });

  it("explains only joined commands when nothing can be remembered", () => {
    const step = { node: "n3", name: "3. 토리", offer: null };
    expect(stepRemember({ tool: "Bash", detail: "git add a && git commit -m x", step })).toEqual({ kind: "joined" });
    expect(stepRemember({ tool: "Bash", detail: "rm -rf build", step })).toBeNull();
    expect(stepRemember({ tool: "Write", detail: "a > b", step })).toBeNull();
  });

  it("spots joined shell commands like the backend", () => {
    expect(isJoinedCommand("Bash", "mkdir a; cd a")).toBe(true);
    expect(isJoinedCommand("Bash", "cat a | wc -l")).toBe(true);
    expect(isJoinedCommand("Bash", "echo $(date)")).toBe(true);
    expect(isJoinedCommand("Bash", "npm test")).toBe(false);
    expect(isJoinedCommand("Write", "a && b")).toBe(false);
  });
});
