/** Prefix an in-site path with the configured base (`SITE_BASE`), so a `/mainspring/` deploy links work. */
export function withBase(path: string): string {
  const base = import.meta.env.BASE_URL || "/";
  if (base === "/") return path;
  const root = base.replace(/\/+$/, "");
  return `${root}${path.startsWith("/") ? path : `/${path}`}`;
}
