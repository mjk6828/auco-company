import { describe, expect, it } from "vitest";
import { bundleOf, stepButtonText, stepRemember } from "./stepGrant";

const wf = { kind: "workflow" as const, node_id: "n3" };

describe("🔑 remembering on a recipe step", () => {
  it("finds the smallest bundle by the first words", () => {
    expect(bundleOf("git status")?.key).toBe("@git-look");
    expect(bundleOf("git diff --stat")?.key).toBe("@git-look");
    expect(bundleOf("git add docs/a.md")?.key).toBe("@git-save");
    expect(bundleOf("git commit -m 'x'")?.key).toBe("@git-save");
    expect(bundleOf("mkdir -p out/a")?.key).toBe("@mkdir");
    expect(bundleOf("git switch main")).toBeNull();
    expect(bundleOf("git statusx")).toBeNull();
    expect(bundleOf("mkdirx a")).toBeNull();
    expect(bundleOf("npm test")).toBeNull();
  });

  it("takes the backend's word when it has one", () => {
    const step = { node: "n3", name: "3. 토리", offer: { grant: "@git-save", label: "📝 git 새 브랜치에 기록" } };
    const r = stepRemember({ tool: "Bash", rule: "Bash(git add a)", detail: "", step });
    expect(r).toEqual({ kind: "bundle", grant: "@git-save", label: "📝 git 새 브랜치에 기록", step: "이 레시피의 '3. 토리' 단계" });
    expect(stepButtonText(r as never)).toBe("✅ 허용하고, 이 레시피의 '3. 토리' 단계에서는 늘 📝 git 새 브랜치에 기록");
    expect(stepRemember({ tool: "Bash", rule: null, detail: "git add a && git commit -m x", step: { ...step, offer: null } })).toEqual({ kind: "joined" });
    expect(stepRemember({ tool: "Write", rule: null, detail: "a > b", step: { ...step, offer: null } })).toBeNull();
    expect(stepRemember({ tool: "Bash", rule: "Bash(ls)", detail: "", step: null }, wf)).toBeNull();
    const rule = stepRemember({ tool: "Bash", rule: "Bash(npm test)", detail: "", step: { ...step, name: "", offer: { grant: "Bash(npm test)" } } });
    expect(stepButtonText(rule as never)).toBe("✅ 허용하고, 이 단계에서는 이 명령 늘 허용");
  });

  it("works it out from the task on a backend without it", () => {
    expect(stepRemember({ tool: "Bash", rule: "Bash(git add a.md)", detail: "" }, { kind: "order", node_id: null })).toBeNull();
    expect(stepRemember({ tool: "Bash", rule: "Bash(git add a.md)", detail: "" }, null)).toBeNull();
    expect(stepRemember({ tool: "Bash", rule: "Bash(git add a.md)", detail: "" }, wf)).toMatchObject({ kind: "bundle", grant: "@git-save" });
    expect(stepRemember({ tool: "Bash", rule: "Bash(npm test)", detail: "" }, wf)).toEqual({ kind: "rule", grant: "Bash(npm test)", step: "이 단계" });
    expect(stepRemember({ tool: "WebFetch", rule: "WebFetch(domain:a.com)", detail: "" }, wf)).toMatchObject({ kind: "rule" });
    expect(stepRemember({ tool: "Bash", rule: null, detail: "mkdir a; cd a" }, wf)).toEqual({ kind: "joined" });
    expect(stepRemember({ tool: "Bash", rule: null, detail: "rm -rf build" }, wf)).toBeNull();
    expect(stepRemember({ tool: "Write", rule: null, detail: "x" }, wf)).toBeNull();
  });
});
