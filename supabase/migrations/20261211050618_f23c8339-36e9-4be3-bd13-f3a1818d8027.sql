CREATE TABLE public.crm_agent_meeting_offers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agent_id uuid,
  conversation_id uuid REFERENCES public.crm_agent_conversations(id) ON DELETE SET NULL,
  cycle integer,
  lead_id uuid,
  deal_id uuid,
  seller_team_member_id uuid,
  seller_name text,
  product text,
  options jsonb NOT NULL DEFAULT '[]'::jsonb,
  rules_version text NOT NULL,
  consulted_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'offered' CHECK (status IN ('offered','booking','booked','conflict','declined','expired','failed','superseded')),
  selected_option integer,
  booked_start timestamptz,
  result text,
  result_detail jsonb,
  crm_activity_id uuid,
  calendar_event_id text,
  meeting_url text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT ALL ON public.crm_agent_meeting_offers TO service_role;
ALTER TABLE public.crm_agent_meeting_offers ENABLE ROW LEVEL SECURITY;
CREATE POLICY "crm_agent_meeting_offers service only" ON public.crm_agent_meeting_offers FOR ALL TO service_role USING (true) WITH CHECK (true);
-- Uma oferta em aberto por conversa: a escolha do contato sempre recupera a oferta apresentada.
CREATE UNIQUE INDEX crm_agent_meeting_offers_open_conv ON public.crm_agent_meeting_offers (conversation_id) WHERE status IN ('offered','booking');
-- Dois contatos nunca reservam o mesmo horário do mesmo vendedor.
CREATE UNIQUE INDEX crm_agent_meeting_offers_seller_slot ON public.crm_agent_meeting_offers (seller_team_member_id, booked_start) WHERE status IN ('booking','booked');
CREATE INDEX crm_agent_meeting_offers_lead ON public.crm_agent_meeting_offers (lead_id, created_at DESC);
CREATE INDEX crm_agent_meeting_offers_seller_time ON public.crm_agent_meeting_offers (seller_team_member_id, consulted_at DESC);