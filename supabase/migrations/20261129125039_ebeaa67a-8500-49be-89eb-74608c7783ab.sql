DO $do$
DECLARE v_id uuid;
BEGIN
  IF EXISTS (SELECT 1 FROM public.team_members t WHERE lower(t.email)='marcelo.cestari@smartdent.com' OR t.nome_completo ILIKE '%cestari%' OR EXISTS (SELECT 1 FROM unnest(ARRAY[t.whatsapp_number,t.evolution_phone,t.notification_phone]) p(v) CROSS JOIN LATERAL (SELECT regexp_replace(coalesce(p.v,''),'\D','','g') d) x WHERE right(x.d,8)='81372000' AND (CASE WHEN length(x.d)>=12 AND x.d LIKE '55%' THEN substr(x.d,3,2) ELSE left(x.d,2) END)='16')) THEN
    RAISE EXCEPTION 'Cadastro correspondente já existe; revisar para evitar duplicidade';
  END IF;
  INSERT INTO public.team_members (nome_completo,email,whatsapp_number,role,ativo,messaging_provider)
  VALUES ('Marcelo Cestari','marcelo.cestari@smartdent.com','5516981372000','operacao',true,'none') RETURNING id INTO v_id;
  IF public.fn_team_member_by_phone('5516981372000') IS DISTINCT FROM v_id OR public.fn_team_member_by_phone('16981372000') IS DISTINCT FROM v_id THEN
    RAISE EXCEPTION 'Telefone não reconhecido pelo AUTO';
  END IF;
END $do$;