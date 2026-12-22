// Plain text checks for words that came from an agent (no feature knowledge here).

// Characters that render as nothing (or reorder text) yet still run: bidi controls, zero-width, other controls.
const HIDDEN = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\u00AD\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF]/g;

/** Make invisible characters visible as ⟨U+XXXX⟩, so what the owner reads is what would run. */
export function revealHidden(text: string): { text: string; hidden: boolean } {
  let hidden = false;
  const shown = text.replace(HIDDEN, (ch) => {
    hidden = true;
    return `⟨U+${ch.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")}⟩`;
  });
  return { text: shown, hidden };
}

/** Same test as backend work/domain/approval.py `_SHELL_PLUMBING`: joining, pipes, substitution, redirects. */
const PLUMBING = /;|&&|\|\||\||`|\$\(|\$\{|>|</;

/** A shell command joined with others (&&, ;, a pipe, a redirect…). */
export function isJoinedShell(command: string): boolean {
  return PLUMBING.test(command);
}
