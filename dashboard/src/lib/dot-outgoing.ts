const literal = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export function dotRenderedLinkPattern(body: string): string | undefined {
  const wanted = body.replace(/\s+/g, " ").trim().split(/(`+[\s\S]*?`+)/)
    .map((part, index) => index % 2 ? part : part.replace(/(?<!\\)\\~/g, "~")).join("");
  const links = [...wanted.matchAll(/(\[[^\[\]]{1,160}\])\((https?:\/\/[^\s()[\]]{1,512})\)(\)?[\p{L}\p{N}]{0,12})/gu)];
  if (!links.length || links.length > 24) return;

  let pattern = "^", offset = 0;
  for (const link of links) {
    const [original, label, url, suffix] = link;
    const index = link.index ?? 0;
    pattern += literal(wanted.slice(offset, index));
    // Dot sometimes wraps a URL a second time inside already formatted link
    // text. Both URL copies and the label must match the original exactly.
    const displayed = [original, `${label}[${url}](${url}))${suffix}`];
    if (suffix.startsWith(")")) {
      displayed.push(`${label}\\([${url})${suffix}](${url})${suffix.slice(1)})`);
    }
    pattern += `(?:${displayed.map(literal).join("|")})`;
    offset = index + original.length;
  }
  return pattern + literal(wanted.slice(offset)) + "$";
}
