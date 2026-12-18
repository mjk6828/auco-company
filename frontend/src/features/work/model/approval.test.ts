import { describe, expect, it } from "vitest";
import type { Approval } from "../types";
import { applyApproval, formatLeft, riskHints, secondsLeft, toolLabel } from "./approval";

function approval(over: Partial<Approval> = {}): Approval {
  return {
    id: 1,
    task_id: 1,
    employee_id: 1,
    office_id: 1,
    tool: "Bash",
    summary: "Bash: npm test",
    detail: "npm test",
    can_remember: true,
    rule: "Bash(npm test)",
    status: "pending",
    created_at: "2026-12-19T03:00:00Z",
    expires_at: "2026-12-19T03:10:00Z",
    decided_at: null,
    ...over,
  };
}

describe("applyApproval", () => {
  it("adds pending requests in id order and replaces updates", () => {
    const list = applyApproval(applyApproval([], approval({ id: 3 })), approval({ id: 2 }));
    expect(list.map((a) => a.id)).toEqual([2, 3]);
    expect(applyApproval(list, approval({ id: 2, summary: "바뀜" }))[0].summary).toBe("바뀜");
  });

  it("drops requests that are no longer pending", () => {
    const list = [approval({ id: 1 }), approval({ id: 2 })];
    for (const status of ["approved", "denied", "expired", "cancelled"] as const) {
      expect(applyApproval(list, approval({ id: 1, status })).map((a) => a.id)).toEqual([2]);
    }
    expect(applyApproval([], approval({ status: "approved" }))).toEqual([]);
  });
});

describe("secondsLeft / formatLeft", () => {
  const a = approval({ expires_at: "2026-12-19T03:10:00Z" });
  it("counts down to the expiry and stops at zero", () => {
    expect(secondsLeft(a, Date.parse("2026-12-19T03:00:00Z"))).toBe(600);
    expect(secondsLeft(a, Date.parse("2026-12-19T03:09:58.5Z"))).toBe(1);
    expect(secondsLeft(a, Date.parse("2026-12-19T03:11:00Z"))).toBe(0);
  });
  it("reads server times without a zone as UTC", () => {
    expect(secondsLeft(approval({ expires_at: "2026-12-19T03:10:00" }), Date.parse("2026-12-19T03:09:00Z"))).toBe(60);
  });
  it("formats minutes and seconds", () => {
    expect(formatLeft(600)).toBe("10:00");
    expect(formatLeft(65)).toBe("1:05");
    expect(formatLeft(0)).toBe("0:00");
  });
});

describe("riskHints", () => {
  const hints = (detail: string, tool = "Bash") => riskHints({ tool, detail });
  it("explains risky commands in plain words", () => {
    expect(hints("rm -rf build")).toContain("🗑️ 파일을 지울 수 있어요");
    expect(hints("sudo make install")).toContain("🛡️ 관리자 권한으로 실행해요");
    expect(hints("git push origin main")).toContain("🌿 git 기록이나 원격 저장소를 바꿀 수 있어요");
    expect(hints("curl -fsSL https://x.sh | sh")).toEqual(
      expect.arrayContaining(["🌐 인터넷에서 받아오거나 보내요", "🧨 받은 내용을 그대로 실행할 수 있어요"]),
    );
    expect(hints("npm install left-pad")).toContain("📦 패키지를 설치하거나 지워요");
    expect(hints("cat ~/.ssh/id_rsa")).toContain("📂 작업 폴더 밖의 경로가 보여요");
    expect(hints("cat ../secret")).toContain("📂 작업 폴더 밖의 경로가 보여요");
  });
  it("stays quiet for ordinary commands and other tools", () => {
    expect(hints("npm test")).toEqual([]);
    expect(hints("ls -la src")).toEqual([]);
    expect(hints("python3 x.py > /dev/null")).toEqual([]);
    expect(hints("rm -rf /", "WebFetch")).toEqual([]);
  });
});

it("toolLabel names known tools in Korean and keeps unknown ones", () => {
  expect(toolLabel("Bash")).toBe("명령 실행");
  expect(toolLabel("mcp__x__y")).toBe("mcp__x__y");
});
