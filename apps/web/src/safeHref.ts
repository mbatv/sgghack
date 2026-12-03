// Links in a report come from web search and the model, so only http(s) URLs become clickable.
export function safeHref(u?: string | null): string | undefined {
  try {
    const p = new URL(u ?? '')
    return p.protocol === 'https:' || p.protocol === 'http:' ? p.href : undefined
  } catch {
    return undefined
  }
}
