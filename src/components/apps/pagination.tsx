import Link from "next/link";
import type { Locale } from "@/lib/i18n";

export function Pagination({
  lang,
  page,
  totalPages,
  searchParams,
  basePath,
}: {
  lang: Locale;
  page: number;
  totalPages: number;
  searchParams: Record<string, unknown>;
  /** Route the page links point at; defaults to the /apps listing. */
  basePath?: string;
}) {
  if (totalPages <= 1) return null;
  const root = basePath ?? `/${lang}/apps`;
  // Internal filter keys use the repo's camelCase names; the public routes
  // read the snake_case query params (same mapping as FiltersBar).
  const paramName = (key: string) =>
    key === "categorySlugs" ? "category" : key === "mushafType" ? "mushaf_type" : key;
  function href(p: number) {
    const params = new URLSearchParams();
    for (const [k, v] of Object.entries(searchParams)) {
      // internal-only keys never belong in the public URL
      if (k === "page" || k === "ordering" || k === "pageSize" || k === "status") continue;
      if (!v || (Array.isArray(v) && v.length === 0)) continue;
      params.set(paramName(k), Array.isArray(v) ? v.join(",") : String(v));
    }
    if (p > 1) params.set("page", String(p));
    const qs = params.toString();
    return `${root}${qs ? `?${qs}` : ""}`;
  }
  // Compact window instead of every page number: rendering all 8+ buttons
  // stretched the row edge-to-edge on mobile (and overflowed it before the
  // flex-wrap fix). Show first, last and current±1 with "…" gaps — a small
  // centered group at any viewport.
  const shown = new Set<number>([1, totalPages, page - 1, page, page + 1]);
  const items: (number | "gap")[] = [];
  let prev = 0;
  for (const p of [...shown].filter((n) => n >= 1 && n <= totalPages).sort((a, b) => a - b)) {
    if (prev && p - prev > 1) items.push("gap");
    items.push(p);
    prev = p;
  }
  return (
    // flex-wrap kept as a safety net on ultra-narrow screens (280px) where
    // even the windowed row + Prev/Next labels can exceed the viewport.
    <nav
      className="mt-8 flex flex-wrap items-center justify-center gap-1.5 sm:gap-2"
      aria-label="Pagination"
    >
      {page > 1 && (
        <Link href={href(page - 1)} className="rounded-app border border-border px-2.5 py-1.5 text-sm sm:px-3">
          {lang === "ar" ? "السابق" : "Prev"}
        </Link>
      )}
      {items.map((it, i) =>
        it === "gap" ? (
          <span
            key={`gap-${i}`}
            className="px-1 text-sm text-text-secondary select-none"
            aria-hidden="true"
          >
            …
          </span>
        ) : (
          <Link
            key={it}
            href={href(it)}
            aria-current={it === page ? "page" : undefined}
            className={`rounded-app px-2.5 py-1.5 text-sm sm:px-3 ${
              it === page
                ? "bg-primary text-white"
                : "border border-border text-text-secondary hover:border-primary"
            }`}
          >
            {it}
          </Link>
        ),
      )}
      {page < totalPages && (
        <Link href={href(page + 1)} className="rounded-app border border-border px-2.5 py-1.5 text-sm sm:px-3">
          {lang === "ar" ? "التالي" : "Next"}
        </Link>
      )}
    </nav>
  );
}
