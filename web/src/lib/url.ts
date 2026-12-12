/** Prefix an in-site path with the configured base (`SITE_BASE`), so a `/mainspring/` deploy links work. */
export function withBase(path: string): string {
  const base = import.meta.env.BASE_URL || "/";
  if (base === "/") return path;
  const root = base.replace(/\/+$/, "");
  return `${root}${path.startsWith("/") ? path : `/${path}`}`;
}

/** The live agreement view. The site is static, so this path resolves through the shell's 404 page. */
export function agreementPath(id: string): string {
  return withBase(`/app/a/${id.toLowerCase()}`);
}
