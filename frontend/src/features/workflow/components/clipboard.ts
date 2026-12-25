export const FAILED = "복사하지 못했어요. 글을 직접 골라 복사해 주세요.";

/** Plain text to the clipboard (no clipboard API outside a secure context, e.g. http://<LAN-IP>: rejects). */
export function copyText(text: string): Promise<void> {
  return Promise.resolve().then(() => navigator.clipboard.writeText(text));
}

/** 📝 HTML (built by the app, see `blogHtml`) and the same text without marks. Where the browser can't put HTML on the
 * clipboard only the plain text goes: resolves to false then. */
export async function copyRich(html: string, plain: string): Promise<boolean> {
  if (typeof ClipboardItem !== "undefined" && typeof navigator.clipboard?.write === "function") {
    try {
      await navigator.clipboard.write([
        new ClipboardItem({
          "text/html": new Blob([html], { type: "text/html" }),
          "text/plain": new Blob([plain], { type: "text/plain" }),
        }),
      ]);
      return true;
    } catch {
      // e.g. a browser that refuses text/html: the plain text below
    }
  }
  await copyText(plain);
  return false;
}

/** ⬇️ a file made here in the browser (nothing goes to the server). */
export function download(name: string, file: Blob) {
  const url = URL.createObjectURL(file);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.rel = "noopener";
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000); // slow disks and Safari may still be reading it
}

/** One picture. Given while still being made: a browser may only let us write right at the click. */
export async function copyImage(png: Promise<Blob>): Promise<void> {
  if (typeof ClipboardItem === "undefined" || typeof navigator.clipboard?.write !== "function") throw new Error("no image clipboard");
  await navigator.clipboard.write([new ClipboardItem({ "image/png": png })]);
}
