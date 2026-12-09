-- ── helpers ─────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.fn_crm_norm(t text)
RETURNS text LANGUAGE sql STABLE SET search_path = public, extensions AS $$
  SELECT lower(regexp_replace(btrim(unaccent(coalesce(t, ''))), '\s+', ' ', 'g'))
$$;

CREATE OR REPLACE FUNCTION public.fn_crm_touch()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN NEW.updated_at := now(); RETURN NEW; END $$;

-- ── responsável do negócio: código a partir do nome (Equipe) ─────────────
CREATE OR REPLACE FUNCTION public.fn_deals_fill_owner_id()
RETURNS trigger LANGUAGE plpgsql SET search_path = public, extensions AS $$
DECLARE v_id int; v_n int;
BEGIN
  IF NEW.owner_name IS NULL OR btrim(NEW.owner_name) = '' THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' AND NEW.owner_id IS NOT NULL THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' AND NEW.owner_id IS NOT NULL
     AND (NEW.owner_id IS DISTINCT FROM OLD.owner_id OR NEW.owner_name IS NOT DISTINCT FROM OLD.owner_name) THEN
    RETURN NEW;
  END IF;
  SELECT count(DISTINCT piperun_owner_id), min(piperun_owner_id::int) INTO v_n, v_id
  FROM public.team_members
  WHERE piperun_owner_id ~ '^\d+$' AND public.fn_crm_norm(nome_completo) = public.fn_crm_norm(NEW.owner_name);
  IF v_n = 1 THEN
    NEW.owner_id := v_id;
  ELSIF TG_OP = 'UPDATE' AND NEW.owner_name IS DISTINCT FROM OLD.owner_name THEN
    NEW.owner_id := NULL;
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_deals_fill_owner_id ON public.deals;
CREATE TRIGGER trg_deals_fill_owner_id
BEFORE INSERT OR UPDATE OF owner_name, owner_id ON public.deals
FOR EACH ROW EXECUTE FUNCTION public.fn_deals_fill_owner_id();

-- ── funis e etapas ───────────────────────────────────────────────────────
CREATE TABLE public.crm_pipelines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  piperun_pipeline_id integer NOT NULL UNIQUE,
  piperun_name text NOT NULL,
  display_name text NOT NULL,
  position integer NOT NULL DEFAULT 0,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT ON public.crm_pipelines TO authenticated;
GRANT UPDATE (display_name) ON public.crm_pipelines TO authenticated;
GRANT ALL ON public.crm_pipelines TO service_role;
ALTER TABLE public.crm_pipelines ENABLE ROW LEVEL SECURITY;
CREATE POLICY "crm_pipelines_read" ON public.crm_pipelines FOR SELECT TO authenticated USING (true);
CREATE POLICY "crm_pipelines_admin_rename" ON public.crm_pipelines FOR UPDATE TO authenticated
  USING (public.is_admin((SELECT auth.uid()))) WITH CHECK (public.is_admin((SELECT auth.uid())));
CREATE POLICY "crm_pipelines_service" ON public.crm_pipelines FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE TRIGGER trg_crm_pipelines_touch BEFORE UPDATE ON public.crm_pipelines FOR EACH ROW EXECUTE FUNCTION public.fn_crm_touch();

CREATE TABLE public.crm_pipeline_stages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  pipeline_id uuid NOT NULL REFERENCES public.crm_pipelines(id) ON DELETE CASCADE,
  piperun_stage_id integer NOT NULL,
  piperun_name text NOT NULL,
  display_name text NOT NULL,
  position integer NOT NULL,
  color text,
  allow_win boolean NOT NULL DEFAULT true,
  allow_lose boolean NOT NULL DEFAULT true,
  aliases text[] NOT NULL DEFAULT '{}',
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (pipeline_id, piperun_stage_id)
);
CREATE INDEX crm_pipeline_stages_pipeline_idx ON public.crm_pipeline_stages (pipeline_id, position);
GRANT SELECT ON public.crm_pipeline_stages TO authenticated;
GRANT UPDATE (display_name, color) ON public.crm_pipeline_stages TO authenticated;
GRANT ALL ON public.crm_pipeline_stages TO service_role;
ALTER TABLE public.crm_pipeline_stages ENABLE ROW LEVEL SECURITY;
CREATE POLICY "crm_stages_read" ON public.crm_pipeline_stages FOR SELECT TO authenticated USING (true);
CREATE POLICY "crm_stages_admin_rename" ON public.crm_pipeline_stages FOR UPDATE TO authenticated
  USING (public.is_admin((SELECT auth.uid()))) WITH CHECK (public.is_admin((SELECT auth.uid())));
CREATE POLICY "crm_stages_service" ON public.crm_pipeline_stages FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE TRIGGER trg_crm_stages_touch BEFORE UPDATE ON public.crm_pipeline_stages FOR EACH ROW EXECUTE FUNCTION public.fn_crm_touch();

INSERT INTO public.crm_pipelines (id, piperun_pipeline_id, piperun_name, display_name, position)
VALUES ('c0000000-0000-4000-8000-000000018784', 18784, 'Funil de vendas', 'Funil de vendas', 0);

INSERT INTO public.crm_pipeline_stages (pipeline_id, piperun_stage_id, piperun_name, display_name, position, color, allow_win, allow_lose, aliases) VALUES
('c0000000-0000-4000-8000-000000018784', 99293,  'Sem contato',             'Sem contato',         0, '#3d0000', true,  true,  ARRAY['sem contato','etapa 00','etapa 00 - novos']),
('c0000000-0000-4000-8000-000000018784', 99294,  'C1',                      'C1',                  1, '#800000', false, false, ARRAY['c1','contato feito']),
('c0000000-0000-4000-8000-000000018784', 675815, 'C2',                      'C2',                  2, NULL,      false, false, ARRAY['c2']),
('c0000000-0000-4000-8000-000000018784', 675813, 'C3',                      'C3',                  3, NULL,      false, true,  ARRAY['c3']),
('c0000000-0000-4000-8000-000000018784', 379942, 'SDR / Nutrição',          'SDR / Nutrição',      4, NULL,      false, false, ARRAY['sdr / nutricao','sdr/nutricao','em contato']),
('c0000000-0000-4000-8000-000000018784', 99295,  'Apresentação/Visita',     'Apresentação/Visita', 5, '#D90000', false, false, ARRAY['apresentacao/visita','apresentacao / visita']),
('c0000000-0000-4000-8000-000000018784', 99296,  'Proposta enviada (TEMP)', 'Proposta enviada',    6, '#FD6602', true,  true,  ARRAY['proposta enviada (temp)','proposta enviada','proposta enviada - estag']),
('c0000000-0000-4000-8000-000000018784', 448526, 'Negociação',              'Negociação',          7, NULL,      true,  true,  ARRAY['negociacao']),
('c0000000-0000-4000-8000-000000018784', 674146, 'LTV',                     'LTV',                 8, NULL,      true,  true,  ARRAY['ltv']),
('c0000000-0000-4000-8000-000000018784', 99818,  'Fechamento',              'Fechamento',          9, '#1ce323', true,  true,  ARRAY['fechamento']);

-- etapa do espelho → etapa oficial: primeiro pelo nome reconhecido, depois pelo código
CREATE OR REPLACE FUNCTION public.fn_crm_resolve_stage(p_pipeline integer, p_stage_id integer, p_stage_name text)
RETURNS uuid LANGUAGE sql STABLE SET search_path = public, extensions AS $$
  SELECT s.id
  FROM public.crm_pipeline_stages s
  JOIN public.crm_pipelines p ON p.id = s.pipeline_id
  WHERE p.piperun_pipeline_id = p_pipeline
    AND (public.fn_crm_norm(p_stage_name) = ANY (s.aliases) OR s.piperun_stage_id = p_stage_id)
  ORDER BY (public.fn_crm_norm(p_stage_name) = ANY (s.aliases)) DESC, s.position
  LIMIT 1
$$;

-- ── atividades, notas e arquivos ─────────────────────────────────────────
CREATE TABLE public.crm_activities (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  deal_id uuid NOT NULL REFERENCES public.deals(id) ON DELETE CASCADE,
  lead_id uuid,
  kind text NOT NULL CHECK (kind IN ('ligacao','reuniao','follow_up','tarefa')),
  title text NOT NULL,
  due_at timestamptz,
  done_at timestamptz,
  meeting_url text,
  assigned_team_member_id uuid,
  assigned_name text,
  created_by uuid,
  created_by_name text,
  piperun_activity_id bigint,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX crm_activities_deal_idx ON public.crm_activities (deal_id, done_at, due_at);
CREATE INDEX crm_activities_lead_idx ON public.crm_activities (lead_id);
GRANT SELECT ON public.crm_activities TO authenticated;
GRANT ALL ON public.crm_activities TO service_role;
ALTER TABLE public.crm_activities ENABLE ROW LEVEL SECURITY;
CREATE POLICY "crm_activities_admin_read" ON public.crm_activities FOR SELECT TO authenticated USING (public.is_admin((SELECT auth.uid())));
CREATE POLICY "crm_activities_service" ON public.crm_activities FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE TRIGGER trg_crm_activities_touch BEFORE UPDATE ON public.crm_activities FOR EACH ROW EXECUTE FUNCTION public.fn_crm_touch();

CREATE TABLE public.crm_notes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  deal_id uuid NOT NULL REFERENCES public.deals(id) ON DELETE CASCADE,
  lead_id uuid,
  body text NOT NULL,
  created_by uuid,
  created_by_name text,
  piperun_synced boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX crm_notes_deal_idx ON public.crm_notes (deal_id, created_at DESC);
CREATE INDEX crm_notes_lead_idx ON public.crm_notes (lead_id);
GRANT SELECT ON public.crm_notes TO authenticated;
GRANT ALL ON public.crm_notes TO service_role;
ALTER TABLE public.crm_notes ENABLE ROW LEVEL SECURITY;
CREATE POLICY "crm_notes_admin_read" ON public.crm_notes FOR SELECT TO authenticated USING (public.is_admin((SELECT auth.uid())));
CREATE POLICY "crm_notes_service" ON public.crm_notes FOR ALL TO service_role USING (true) WITH CHECK (true);

CREATE TABLE public.crm_deal_files (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  deal_id uuid NOT NULL REFERENCES public.deals(id) ON DELETE CASCADE,
  lead_id uuid,
  storage_path text NOT NULL,
  file_name text NOT NULL,
  mime_type text,
  size_bytes bigint,
  created_by uuid,
  created_by_name text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX crm_deal_files_deal_idx ON public.crm_deal_files (deal_id, created_at DESC);
GRANT SELECT ON public.crm_deal_files TO authenticated;
GRANT ALL ON public.crm_deal_files TO service_role;
ALTER TABLE public.crm_deal_files ENABLE ROW LEVEL SECURITY;
CREATE POLICY "crm_deal_files_admin_read" ON public.crm_deal_files FOR SELECT TO authenticated USING (public.is_admin((SELECT auth.uid())));
CREATE POLICY "crm_deal_files_service" ON public.crm_deal_files FOR ALL TO service_role USING (true) WITH CHECK (true);

-- ── quadro do funil (somente serviço; a função do CRM confere quem é o dono) ──
CREATE OR REPLACE FUNCTION public.fn_crm_board(
  p_pipeline integer, p_all boolean, p_owner_id integer, p_owner_name text,
  p_search text DEFAULT NULL, p_limit integer DEFAULT 40, p_sort text DEFAULT 'recent', p_from timestamptz DEFAULT NULL
) RETURNS jsonb LANGUAGE sql STABLE SET search_path = public, extensions AS $$
WITH q AS (SELECT nullif(public.fn_crm_norm(p_search), '') s, nullif(regexp_replace(coalesce(p_search, ''), '\D', '', 'g'), '') digits),
base AS (
  SELECT d.id, d.piperun_deal_id, d.value, d.owner_id, d.owner_name, d.stage_name,
         coalesce(d.piperun_created_at, d.created_at) AS created_at,
         coalesce(d.last_contact_at, d.last_stage_updated_at, d.piperun_updated_at, d.updated_at) AS last_at,
         public.fn_crm_resolve_stage(d.pipeline_id, d.stage_id, d.stage_name) AS stage_uuid,
         lc.id AS lead_id,
         coalesce(nullif(btrim(lc.nome), ''), nullif(btrim(pe.nome), ''), nullif(btrim(d.deal_title), ''), 'Sem nome') AS nome,
         lc.telefone_normalized AS telefone, lc.email,
         coalesce(nullif(btrim(lc.produto_interesse), ''), nullif(btrim(lc.produto_interesse_auto), ''), nullif(btrim(d.product), '')) AS produto,
         co.nome AS empresa
  FROM public.deals d
  LEFT JOIN public.lia_attendances l ON l.id = d.lead_id
  LEFT JOIN public.lia_attendances lc ON lc.id = coalesce(l.merged_into, l.id) AND lc.merged_into IS NULL
  LEFT JOIN public.people pe ON pe.id = d.person_id
  LEFT JOIN public.companies co ON co.id = d.company_id
  CROSS JOIN q
  WHERE d.pipeline_id = p_pipeline AND d.status = 'aberta' AND coalesce(d.is_deleted, false) = false
    AND (p_all
         OR (p_owner_id IS NOT NULL AND d.owner_id = p_owner_id)
         OR (d.owner_id IS NULL AND nullif(btrim(coalesce(p_owner_name, '')), '') IS NOT NULL
             AND public.fn_crm_norm(d.owner_name) = public.fn_crm_norm(p_owner_name)))
    AND (p_from IS NULL OR coalesce(d.piperun_created_at, d.created_at) >= p_from)
    AND (q.s IS NULL
         OR public.fn_crm_norm(coalesce(lc.nome, pe.nome, d.deal_title)) LIKE '%' || q.s || '%'
         OR lower(coalesce(lc.email, '')) LIKE '%' || q.s || '%'
         OR public.fn_crm_norm(co.nome) LIKE '%' || q.s || '%'
         OR d.piperun_deal_id = q.digits
         OR (length(q.digits) >= 4 AND coalesce(lc.telefone_normalized, '') LIKE '%' || q.digits || '%'))
),
ranked AS (
  SELECT b.*, row_number() OVER (
    PARTITION BY b.stage_uuid
    ORDER BY CASE WHEN p_sort = 'value' THEN b.value END DESC NULLS LAST,
             CASE WHEN p_sort = 'created' THEN b.created_at END DESC NULLS LAST,
             CASE WHEN p_sort = 'oldest' THEN b.last_at END ASC NULLS LAST,
             b.last_at DESC NULLS LAST, b.id
  ) AS rn
  FROM base b
)
SELECT jsonb_build_object(
  'total_count', (SELECT count(*) FROM base),
  'total_value', (SELECT coalesce(sum(value), 0) FROM base),
  'stages', coalesce((SELECT jsonb_agg(jsonb_build_object('stage_id', stage_uuid, 'count', n, 'value', v))
                      FROM (SELECT stage_uuid, count(*) n, coalesce(sum(value), 0) v FROM base GROUP BY 1) x), '[]'::jsonb),
  'cards', coalesce((SELECT jsonb_agg(jsonb_build_object(
      'id', r.id, 'piperun_deal_id', r.piperun_deal_id, 'value', r.value, 'owner_id', r.owner_id, 'owner_name', r.owner_name,
      'stage_id', r.stage_uuid, 'stage_name', r.stage_name, 'created_at', r.created_at, 'last_at', r.last_at,
      'lead_id', r.lead_id, 'nome', r.nome, 'telefone', r.telefone, 'email', r.email, 'produto', r.produto, 'empresa', r.empresa,
      'next_activity', (SELECT jsonb_build_object('id', a.id, 'kind', a.kind, 'title', a.title, 'due_at', a.due_at)
                        FROM public.crm_activities a WHERE a.deal_id = r.id AND a.done_at IS NULL
                        ORDER BY a.due_at NULLS LAST, a.created_at LIMIT 1),
      'open_activities', (SELECT count(*) FROM public.crm_activities a WHERE a.deal_id = r.id AND a.done_at IS NULL)
    ) ORDER BY r.rn) FROM ranked r WHERE r.rn <= greatest(1, least(coalesce(p_limit, 40), 500))), '[]'::jsonb)
)
$$;
REVOKE ALL ON FUNCTION public.fn_crm_board(integer, boolean, integer, text, text, integer, text, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_crm_board(integer, boolean, integer, text, text, integer, text, timestamptz) TO service_role;