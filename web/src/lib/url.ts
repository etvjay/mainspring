/** Prefix an in-site path with the configured base (`SITE_BASE`), so a `/mainspring/` deploy links work. */
export function withBase(path: string): string {
  const base = import.meta.env.BASE_URL || "/";
  if (base === "/") return path;
  const root = base.replace(/\/+$/, "");
  return `${root}${path.startsWith("/") ? path : `/${path}`}`;
}

/**
 * The live agreement view.
 *
 * The id travels as `?id=`, never as a path segment: a static host serves `/app/a/` from its
 * `index.html`, and `/app/a/<id>` exists only where a 404 fallback is wired. A visitor who has just
 * funded an agreement must not land on the 404.
 */
export function agreementPath(id: string): string {
  return `${withBase("/app/a/")}?id=${id.toLowerCase()}`;
}
