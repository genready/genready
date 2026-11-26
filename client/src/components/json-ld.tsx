/**
 * Structured data for crawlers. JSON.stringify leaves `</script>` as is, so a
 * title holding it would end the tag early. `<` is still `<` to a JSON
 * parser, but the HTML parser does not see a tag.
 */
export function JsonLd({ data }: { data: object }) {
  return (
    <script
      type="application/ld+json"
      dangerouslySetInnerHTML={{ __html: JSON.stringify(data).replace(/</g, '\\u003c') }}
    />
  );
}
