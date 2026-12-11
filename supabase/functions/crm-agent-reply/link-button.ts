/** Sends only the action beside a URL button; ordinary channels keep the link usable. */
export async function sendActionLink(body: string, label: string, url: string, deps: {
  button?: (interactive: unknown) => Promise<{ ok: boolean }>;
  record: (content: string) => Promise<void>;
  text: (content: string) => Promise<boolean>;
}): Promise<boolean> {
  if (deps.button) {
    const result = await deps.button({ type: "cta_url", body: { text: body.slice(0, 1000) }, action: { name: "cta_url", parameters: { display_text: label.slice(0, 20), url } } }).catch(() => ({ ok: false }));
    if (result.ok) { await deps.record(body); return true; }
  }
  return await deps.text(`${body}\n${url}`);
}