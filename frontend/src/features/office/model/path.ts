/** "/Users/me/app" → [["/", "/"], ["Users", "/Users"], ["me", "/Users/me"], ["app", "/Users/me/app"]] */
export function crumbs(path: string): [string, string][] {
  if (!path.startsWith("/")) return [[path, path]];
  const parts = path.split("/").filter(Boolean);
  return [["/", "/"], ...parts.map((p, i): [string, string] => [p, "/" + parts.slice(0, i + 1).join("/")])];
}
