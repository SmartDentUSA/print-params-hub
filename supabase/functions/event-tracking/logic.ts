// Regras puras do painel de links e QR Codes dos eventos.
import { z } from "npm:zod@3";
import { TRACKING_CHANNELS } from "../_shared/event-tracking.ts";

export const BodySchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("overview"), event_id: z.string().uuid() }),
  z.object({
    action: z.literal("create"),
    event_id: z.string().uuid(),
    form_id: z.string().uuid(),
    channel: z.enum(TRACKING_CHANNELS),
    label: z.string().trim().max(80).optional(),
    campaign_id: z.string().uuid().nullable().optional(),
    campaign_label: z.string().trim().max(80).optional(),
    target: z.enum(["form", "landing_page"]).default("form"),
    kinds: z.array(z.enum(["link", "qr"])).min(1).max(2),
  }),
  z.object({ action: z.literal("archive"), event_id: z.string().uuid(), link_id: z.string().uuid(), archived: z.boolean() }),
]);
