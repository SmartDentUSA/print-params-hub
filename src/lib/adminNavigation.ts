/** Leaving CRM removes its URL state so other tools cannot reopen it. */
export function sectionSearchParams(previous: URLSearchParams, section: string, sub?: string): URLSearchParams {
  const next = new URLSearchParams(previous);
  if (section !== "so-crm") {
    for (const key of [...next.keys()]) {
      if (key.startsWith("crm_")) next.delete(key);
    }
  }
  if (sub) next.set("sub", sub);
  return next;
}