/**
 * Renders a JSON-LD structured-data block. Server component — the script is in
 * the SSR HTML for crawlers. Used for Organization / RealEstateListing /
 * BreadcrumbList schemas.
 */
export function JsonLd({ data }: { data: Record<string, unknown> }) {
  return (
    <script
      type="application/ld+json"
      // Content is app-authored (no user input) — safe to inline.
      dangerouslySetInnerHTML={{ __html: JSON.stringify(data) }}
    />
  );
}
