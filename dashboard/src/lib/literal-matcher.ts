/** Compile literal alternatives once instead of rescanning every long transcript per ID. */
export function includesAnyLiteral(values: readonly string[]): (text: string) => boolean {
  const unique = [...new Set(values)];
  if (unique.includes("")) return () => true;
  const patterns: RegExp[] = [];
  for (let offset = 0; offset < unique.length; offset += 256) {
    patterns.push(new RegExp(unique.slice(offset, offset + 256)
      .map(value => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")));
  }
  return text => patterns.some(pattern => pattern.test(text));
}
