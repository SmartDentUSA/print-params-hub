import { beyondPageSlugBase, beyondPageUrl } from "./beyond-page.ts";

/** The personal credential is preserved; the name is presentation, never authorization. */
export function professionalPortalUrl(name: string | null | undefined, token: string): string {
  return `${beyondPageUrl(beyondPageSlugBase(name))}?acesso=${encodeURIComponent(token)}`;
}