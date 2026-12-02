/**
 * Renders a JSON-LD structured-data block. Server component — the script is in
 * the SSR HTML for crawlers. Used for Organization / RealEstateListing /
 * BreadcrumbList / RealEstateAgent / Person schemas.
 */
export function JsonLd({ data }: { data: Record<string, unknown> }) {
  return (
    <script
      type="application/ld+json"
      // Escaping `<` keeps a business name that contains `</script>` from ending the tag (agency and lister pages carry user text).
      dangerouslySetInnerHTML={{ __html: JSON.stringify(data).replace(/</g, '\\u003c') }}
    />
  );
}
