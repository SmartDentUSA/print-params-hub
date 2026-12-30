-- Fixtures sintéticas. Cada bloco avisa "ok: ..." ou levanta FALHOU.
\set ON_ERROR_STOP 1
create schema t;
create function t.inv(p_inv text, p_sub text, p_cus text, p_price text, p_product text, p_reason text, p_paid int, p_subtotal int, p_discount int,
  p_paid_at timestamptz, p_legacy boolean default false, p_created timestamptz default null) returns jsonb language sql as $$
  select jsonb_build_object('id', 'evt', 'livemode', true, 'created', extract(epoch from coalesce(p_created, p_paid_at))::bigint, 'data', jsonb_build_object('object',
    jsonb_strip_nulls(jsonb_build_object('id', p_inv, 'object', 'invoice', 'customer', p_cus, 'status', 'paid', 'currency', 'brl',
      'amount_paid', p_paid, 'subtotal', p_subtotal, 'billing_reason', p_reason, 'customer_name', 'Cliente Sintético',
      'total_discount_amounts', case when p_discount > 0 then jsonb_build_array(jsonb_build_object('amount', p_discount)) else '[]'::jsonb end,
      'status_transitions', jsonb_build_object('paid_at', extract(epoch from p_paid_at)::bigint),
      'subscription', case when p_legacy then p_sub end,
      'parent', case when not p_legacy and p_sub is not null then jsonb_build_object('subscription_details', jsonb_build_object('subscription', p_sub)) end,
      'lines', jsonb_build_object('data', jsonb_build_array(case when p_legacy
         then jsonb_build_object('description', 'linha', 'quantity', 1, 'amount', p_subtotal, 'price', jsonb_build_object('id', p_price, 'product', p_product))
         else jsonb_build_object('description', 'linha', 'quantity', 1, 'amount', p_subtotal, 'pricing', jsonb_build_object('price_details', jsonb_build_object('price', p_price, 'product', p_product))) end))))))
$$;
create function t.ok(p boolean, p_msg text) returns void language plpgsql as $$ begin if p is not true then raise exception 'FALHOU: %', p_msg; end if; raise notice 'ok: %', p_msg; end $$;

\set L1 '''00000000-0000-0000-0000-000000000001'''
\set L2 '''00000000-0000-0000-0000-000000000002'''
\set L3 '''00000000-0000-0000-0000-000000000003'''
\set LT '''00000000-0000-0000-0000-00000000000a'''
\set LM '''00000000-0000-0000-0000-00000000000b'''
insert into public.lia_attendances (id, merged_into, is_test, lead_status) values
  (:L1, null, false, 'ativo'), (:L2, null, false, 'ativo'), (:L3, :L1, false, 'merged'), (:LT, null, true, 'ativo'), (:LM, null, false, 'merged');
insert into public.user_roles values ('00000000-0000-0000-0000-0000000000ad', 'admin');
\set DC_M '''price_1To7xiP8OI7c9pGRuXwGRziR'', ''prod_UnjQWYOkltyzYx'''
\set DC_A '''price_1TokbLP8OI7c9pGRVSJCiYKR'', ''prod_UoMzYlc4ToGrOU'''
\set EX_M '''price_1UL687P8OI7c9pGRuM0nZH98'', ''prod_VLnjKpSvQ3VIZG'''
\set EX_A '''price_1UL67qP8OI7c9pGR4iaV5RNr'', ''prod_VLnjPJjuF9LUb1'''

insert into public.stripe_subscriptions (stripe_subscription_id, stripe_customer_id, lead_id, status) values
  ('sub_A', 'cus_A', :L1, 'active'), ('sub_C', 'cus_C0', :L1, 'active'), ('sub_D', 'cus_D0', :L2, 'active'),
  ('sub_E', 'cus_E0', :L3, 'active'), ('sub_F', 'cus_F', :LT, 'active'), ('sub_G', 'cus_G', :LM, 'active'), ('sub_X', 'cus_X', :L2, 'past_due');
insert into public.stripe_payment_units (lead_id, stripe_customer_id, charge_kind, ativacao_status, mensalidade_status) values
  (:L2, 'cus_C', 'ativacao', 'Pendente', null), (:L1, 'cus_A', 'ativacao', 'Pendente', 'Paga');

-- já conciliados (com lead e histórico): primeira mensalidade da sub_A, ativação com desconto, trial a zero, exoplan, legado, checkout da mesma cobrança
insert into public.stripe_webhook_events (event_id, event_type, lead_id, payload, processed_at) values
  ('evt_a0', 'invoice.paid', :L1, t.inv('in_a0', 'sub_A', 'cus_A', :DC_M, 'subscription_create', 119900, 119900, 0, '2026-10-05 15:00+00'), '2026-10-05 15:00+00'),
  ('evt_at', 'invoice.paid', :L1, t.inv('in_at', null, 'cus_AT', :DC_A, 'manual', 257700, 370000, 112300, '2026-10-01 15:00+00'), '2026-10-01 15:00+00'),
  ('evt_tr', 'invoice.paid', :L2, t.inv('in_tr', 'sub_X', 'cus_X', :EX_M, 'subscription_create', 0, 0, 0, '2026-12-01 15:00+00'), '2026-12-01 15:00+00'),
  ('evt_ex', 'invoice.paid', :L2, t.inv('in_ex', null, 'cus_X', :EX_A, 'manual', 129900, 129900, 0, '2026-12-02 15:00+00'), '2026-12-02 15:00+00'),
  ('evt_lg', 'invoice.paid', :L2, t.inv('in_lg', 'sub_X', 'cus_X', :EX_M, 'subscription_cycle', 34900, 34900, 0, '2026-12-31 15:00+00', true), '2026-12-31 15:00+00'),
  ('evt_e0', 'invoice.paid', :L1, t.inv('in_e0', 'sub_E0', 'cus_E', :DC_M, 'subscription_create', 119900, 119900, 0, '2026-09-05 15:00+00'), '2026-09-05 15:00+00'),
  ('evt_co', 'checkout.session.completed', :L2, '{"livemode":true,"data":{"object":{"id":"cs_1","object":"checkout.session","invoice":"in_ex","amount_total":129900,"customer":"cus_X"}}}', '2026-12-02 15:00+00');
insert into public.lead_activity_log (lead_id, event_type, entity_type, entity_id, value_numeric, source_channel, event_data)
select lead_id, 'stripe_invoice_paid', 'stripe', payload->'data'->'object'->>'id', (payload->'data'->'object'->>'amount_paid')::numeric / 100, 'stripe', jsonb_build_object('stripe_event_id', event_id)
from public.stripe_webhook_events where event_type = 'invoice.paid';

-- sem lead
insert into public.stripe_webhook_events (event_id, event_type, payload, error, processed_at) values
  ('evt_ok1', 'invoice.paid', t.inv('in_ok1', 'sub_A', 'cus_A', :DC_M, 'subscription_cycle', 119900, 119900, 0, '2026-11-05 15:00+00'), 'lead_not_found_no_email', '2026-11-05 15:00+00'),
  ('evt_ok2', 'invoice.paid', t.inv('in_ok2', 'sub_A', 'cus_A', :DC_M, 'subscription_cycle', 119900, 119900, 0, '2026-12-05 15:00+00'), 'lead_not_found_no_email', '2026-12-05 15:00+00'),
  ('evt_ok2b', 'invoice.paid', t.inv('in_ok2', 'sub_A', 'cus_A', :DC_M, 'subscription_cycle', 119900, 119900, 0, '2026-12-05 15:00+00'), 'lead_not_found_no_email', '2026-12-05 15:01+00'),
  ('evt_cf', 'invoice.paid', t.inv('in_cf', 'sub_C', 'cus_C', :DC_M, 'subscription_cycle', 119900, 119900, 0, '2026-12-06 15:00+00'), 'lead_not_found_no_email', '2026-12-06 15:00+00'),
  ('evt_or', 'invoice.paid', t.inv('in_or', 'sub_Z', 'cus_Z', :EX_M, 'subscription_create', 34900, 34900, 0, '2026-12-07 15:00+00'), 'lead_not_found_no_email', '2026-12-07 15:00+00'),
  ('evt_sk', 'invoice.paid', t.inv('in_sk', 'sub_D', 'cus_D', :DC_M, 'subscription_cycle', 119900, 119900, 0, '2026-12-08 15:00+00'), 'lead_not_found_no_email', '2026-12-08 15:00+00'),
  ('evt_mg', 'invoice.paid', t.inv('in_mg', 'sub_E', 'cus_E', :DC_M, 'subscription_cycle', 119900, 119900, 0, '2026-12-09 15:00+00'), 'lead_not_found_no_email', '2026-12-09 15:00+00'),
  ('evt_ts', 'invoice.paid', t.inv('in_ts', 'sub_F', 'cus_F', :DC_M, 'subscription_cycle', 119900, 119900, 0, '2026-12-10 15:00+00'), 'lead_not_found_no_email', '2026-12-10 15:00+00'),
  ('evt_dm', 'invoice.paid', t.inv('in_dm', 'sub_G', 'cus_G', :DC_M, 'subscription_cycle', 119900, 119900, 0, '2026-12-10 16:00+00'), 'lead_not_found_no_email', '2026-12-10 16:00+00'),
  ('evt_np', 'invoice.paid', t.inv('in_np', 'sub_Z', 'cus_Z', 'price_novo', 'prod_UnjQWYOkltyzYx', 'subscription_cycle', 150000, 150000, 0, '2026-12-11 15:00+00'), 'lead_not_found_no_email', '2026-12-11 15:00+00'),
  ('evt_bad', 'invoice.paid', '{"data":{"object":{"id":"in_bad","amount_paid":"abc","lines":null}}}', 'lead_not_found_no_email', '2026-12-12 15:00+00'),
  ('evt_emp', 'invoice.paid', '{}', 'lead_not_found_no_email', '2026-12-12 15:00+00'),
  ('evt_lc', 'customer.subscription.updated', '{"data":{"object":{"id":"sub_A","customer":"cus_A","status":"active"}}}', 'lead_not_found_no_email', '2026-12-12 15:00+00'),
  ('evt_lc2', 'customer.subscription.deleted', '{"data":{"object":{"id":"sub_C","customer":"cus_C","status":"canceled"}}}', 'lead_not_found_no_email', '2026-12-12 15:00+00'),
  ('evt_fl', 'invoice.payment_failed', '{"data":{"object":{"id":"in_fl","customer":"cus_Z","parent":{"subscription_details":{"subscription":"sub_Z"}}}}}', 'lead_not_found_no_email', '2026-12-12 15:00+00');

create table t.snap as select
  (select md5(string_agg(s::text, '|' order by s.id)) from public.stripe_subscriptions s) subs,
  (select md5(string_agg(u::text, '|' order by u.id)) from public.stripe_payment_units u) units,
  (select md5(string_agg(l::text, '|' order by l.id)) from public.lia_attendances l) leads,
  (select md5(string_agg(e.event_id || e.payload::text, '|' order by e.event_id)) from public.stripe_webhook_events e) payloads,
  (select count(*) from public.lead_activity_log) acts;

-- resolução por ID exato
select t.ok(public.stripe_resolve_lead('sub_A', 'cus_A', true) @> jsonb_build_object('status', 'unique', 'lead_id', :L1), 'assinatura e cliente concordam: lead único');
select t.ok(public.stripe_resolve_lead('sub_C', 'cus_C', true)->>'status' = 'conflict' and public.stripe_resolve_lead('sub_C', 'cus_C')->>'lead_id' is null, 'assinatura e cliente divergem: conflito, sem lead');
select t.ok(public.stripe_resolve_lead('sub_Z', 'cus_Z', true)->>'status' = 'none', 'sem candidato por ID: órfão');
select t.ok(public.stripe_resolve_lead('sub_D', 'cus_D', true)->>'reason' = 'chave_unica' and public.stripe_resolve_lead('sub_D', 'cus_D', false) @> jsonb_build_object('status', 'unique', 'lead_id', :L2), 'uma só chave: revisão no histórico, aceito no caminho novo');
select t.ok(public.stripe_resolve_lead('sub_E', 'cus_E', true) @> jsonb_build_object('status', 'unique', 'lead_id', :L1), 'cadastro unido resolve para o canônico');
select t.ok(public.stripe_resolve_lead('sub_F', 'cus_F', true)->>'reason' = 'candidato_invalido', 'cadastro de teste fica em revisão');
select t.ok(public.stripe_resolve_lead('sub_G', 'cus_G')->>'status' = 'review', 'cadastro unido sem destino fica em revisão');
select t.ok(public.stripe_resolve_lead(null, null)->>'status' = 'none' and public.stripe_resolve_lead('', '')->>'status' = 'none', 'IDs ausentes nunca casam');

-- fatos e classificação
select t.ok((select (f.amount_paid, f.nominal_amount, f.discount_amount) = (2577.00, 3700.00, 1123.00) from public.stripe_invoice_facts(t.inv('i', null, 'c', :DC_A, 'manual', 257700, 370000, 112300, now())) f), 'desconto: nominal, desconto e valor pago reais');
select t.ok((select f.price_id is not null and f.subscription_id = 's' from public.stripe_invoice_facts(t.inv('i', 's', 'c', :EX_M, 'subscription_cycle', 1, 1, 0, now(), true)) f), 'caminho legado de preço e assinatura aceito');
select t.ok((select f.invoice_id = 'in_bad' and f.amount_paid is null and f.price_id is null and f.line_count = 0 from public.stripe_invoice_facts('{"data":{"object":{"id":"in_bad","amount_paid":"abc","lines":null}}}') f)
  and (select f.invoice_id is null and f.paid_at is null from public.stripe_invoice_facts('{}') f), 'campos ausentes ou inválidos não quebram a leitura');
select t.ok(public.stripe_charge_type('ativacao', 'manual', 2577) = 'ativacao' and public.stripe_charge_type('mensalidade', 'subscription_create', 1199) = 'primeira_mensalidade'
  and public.stripe_charge_type('mensalidade', 'subscription_cycle', 349) = 'renovacao' and public.stripe_charge_type('mensalidade', 'subscription_create', 0) = 'trial_zero'
  and public.stripe_charge_type(null, 'subscription_cycle', 1500) = 'desconhecido' and public.stripe_charge_type('mensalidade', 'subscription_update', 10) = 'desconhecido', 'ativação, primeira mensalidade, renovação, trial zero e desconhecido');

-- visão financeira antes de gravar
select t.ok((select count(*) = 15 and count(distinct invoice_id) = 15 from public.stripe_invoice_ledger), 'uma linha por cobrança paga (evento repetido e inválidos fora)');
select t.ok((select same_charge_checkout and amount_paid = 1299 from public.stripe_invoice_ledger where invoice_id = 'in_ex')
  and (select sum(amount_paid) from public.stripe_invoice_daily where paid_day = '2026-12-02') = 1299, 'cobrança com checkout é contada uma vez');
select t.ok((select charge_type = 'trial_zero' and amount_paid = 0 from public.stripe_invoice_ledger where invoice_id = 'in_tr')
  and (select charge_type = 'renovacao' and family = 'exoplan' from public.stripe_invoice_ledger where invoice_id = 'in_lg')
  and (select charge_type = 'desconhecido' and family is null from public.stripe_invoice_ledger where invoice_id = 'in_np'), 'trial zero, legado e preço novo classificados');
select t.ok((select count(*) from public.stripe_invoice_ledger where reconciliation = 'sem_lead') = 9 and (select count(*) from public.stripe_invoice_ledger where reconciliation = 'conciliado') = 6
  and (select paid_month = '2026-12' and paid_day = '2026-12-31' from public.stripe_invoice_ledger where invoice_id = 'in_lg'), 'situação da conciliação e dia/mês de São Paulo');

-- ensaio: nada é gravado
create table t.dry as select public.stripe_reconcile_paid_invoices() as r;
select t.ok((select r->'by_status'->'unique'->>'n' = '3' and r->'by_status'->'evento_repetido'->>'n' = '1' and r->'by_status'->'conflict'->>'n' = '1' and r->'by_status'->'none'->>'n' = '2'
  and r->'by_status'->'review'->>'n' = '3' and r->'by_status'->'invalido'->>'n' = '2' and (r->>'written')::int = 0 and (r->>'evaluated')::int = 12 from t.dry), 'ensaio classifica únicos, conflito, órfãos, revisão e inválidos');
select t.ok((select (r->'by_status'->'unique'->>'amount')::numeric = 3597 and (r->'unique_by_type'->'dentalcad:renovacao'->>'n')::int = 3 from t.dry), 'ensaio soma o valor dos únicos por tipo');
select t.ok((select count(*) from public.lead_activity_log) = (select acts from t.snap) and not exists (select 1 from public.stripe_reconciliation_log)
  and (select count(*) from public.stripe_webhook_events where lead_id is null) = 15, 'ensaio não grava nada');
select t.ok((select (public.stripe_reconcile_paid_invoices(null, true, '2026-12-01', '2027-01-01')->'by_status'->'unique'->>'n')::int = 2), 'ensaio por período');

-- gravação exige lista explícita
do $$ begin
  begin perform public.stripe_reconcile_paid_invoices(null, false); raise exception 'FALHOU: gravou sem lista'; exception when others then if sqlerrm like 'FALHOU%' then raise; end if; end;
  begin perform public.stripe_reconcile_paid_invoices((select array_agg('e' || g) from generate_series(1, 21) g), false); raise exception 'FALHOU: gravou lote grande'; exception when others then if sqlerrm like 'FALHOU%' then raise; end if; end;
  raise notice 'ok: gravação recusada sem lista explícita ou com mais de 20 eventos';
end $$;

-- gravação: só os eventos listados e só os únicos
create table t.w1 as select public.stripe_reconcile_paid_invoices(array['evt_ok1', 'evt_ok2', 'evt_ok2b', 'evt_cf', 'evt_or', 'evt_ts', 'evt_bad'], false) as r;
select t.ok((select (r->>'written')::int = 2 and (r->>'written_amount')::numeric = 2398 and r->'by_status'->'historico_existente'->>'n' = '1' from t.w1), 'grava só os únicos; evento repetido da mesma cobrança não duplica');
select t.ok((select count(*) = 2 and count(distinct entity_id) = 2 and bool_and(lead_id = :L1 and value_numeric = 1199 and source_channel = 'stripe' and dedupe_hash is not null
    and event_data->>'stripe_subscription_id' = 'sub_A' and event_data->>'charge_type' = 'renovacao' and event_data->>'backfill_reason' = 'reconciled_by_stripe_ids')
  from public.lead_activity_log where entity_id in ('in_ok1', 'in_ok2')), 'duas mensalidades da mesma assinatura: um registro por cobrança, no lead exato');
select t.ok((select event_timestamp = '2026-11-05 15:00+00' and event_data->>'stripe_event_id' = 'evt_ok1' and entity_name like 'Stripe: invoice paid — R$ 1.199,00%' from public.lead_activity_log where entity_id = 'in_ok1'), 'data real do evento, evidência e título');
select t.ok((select count(*) = 2 and bool_and(error = 'reconciled_by_stripe_ids') from public.stripe_webhook_events where event_id in ('evt_ok1', 'evt_ok2') and lead_id = :L1)
  and (select lead_id is null and error = 'lead_not_found_no_email' from public.stripe_webhook_events where event_id = 'evt_ok2b')
  and (select count(*) = 4 from public.stripe_webhook_events where event_id in ('evt_cf', 'evt_or', 'evt_ts', 'evt_bad') and lead_id is null and error = 'lead_not_found_no_email'), 'conflito, órfão, teste e inválido seguem sem lead');
select t.ok((select count(*) = 2 and bool_and(previous_error = 'lead_not_found_no_email' and activity_id is not null and evidence->'resolution'->>'status' = 'unique') from public.stripe_reconciliation_log), 'trilha de auditoria com o estado anterior');

-- replay
create table t.w2 as select public.stripe_reconcile_paid_invoices(array['evt_ok1', 'evt_ok2', 'evt_ok2b'], false) as r;
select t.ok((select (r->>'written')::int = 0 and r->'by_status'->'historico_existente'->>'n' = '1' from t.w2) and (select count(*) from public.lead_activity_log where entity_id in ('in_ok1', 'in_ok2')) = 2
  and (select count(*) from public.stripe_reconciliation_log) = 2, 'reexecução não duplica histórico nem auditoria');
select t.ok((select reconciliation = 'conciliado' and history_rows = 1 and lead_id = :L1 from public.stripe_invoice_ledger where invoice_id = 'in_ok2')
  and (select count(*) from public.stripe_invoice_ledger) = 15, 'visão passa a mostrar a cobrança conciliada, uma vez');

-- histórico descartado pelo gatilho desfaz o vínculo
insert into public.lead_activity_log (lead_id, event_type, entity_type, entity_id, source_channel, dedupe_hash) values (:L1, 'stripe_invoice_paid', 'outro', 'x', 'stripe', md5('stripe_invoice_paid|invoice:in_mg'));
do $$ begin
  begin perform public.stripe_reconcile_paid_invoices(array['evt_mg'], false); raise exception 'FALHOU: vinculou sem histórico';
  exception when others then if sqlerrm like 'FALHOU%' then raise; end if; end;
  if (select lead_id from public.stripe_webhook_events where event_id = 'evt_mg') is not null then raise exception 'FALHOU: vínculo ficou sem histórico'; end if;
  raise notice 'ok: histórico descartado desfaz o vínculo do evento';
end $$;

-- ciclo de vida, falhas e pagamentos sem lead: só relatório
select t.ok((select events = 1 and status = 'unique' from public.stripe_unlinked_report() where event_type = 'customer.subscription.updated')
  and (select status = 'conflict' from public.stripe_unlinked_report() where event_type = 'customer.subscription.deleted')
  and (select status = 'none' and amount is null from public.stripe_unlinked_report() where event_type = 'invoice.payment_failed'), 'relatório dos sem lead não trata falha como pagamento');

-- nada além de histórico, vínculo do evento e auditoria
select t.ok((select s.subs = (select md5(string_agg(x::text, '|' order by x.id)) from public.stripe_subscriptions x)
  and s.units = (select md5(string_agg(u::text, '|' order by u.id)) from public.stripe_payment_units u)
  and s.leads = (select md5(string_agg(l::text, '|' order by l.id)) from public.lia_attendances l)
  and s.payloads = (select md5(string_agg(e.event_id || e.payload::text, '|' order by e.event_id)) from public.stripe_webhook_events e) from t.snap s), 'assinaturas, unidades, leads e eventos originais intactos');
select t.ok(not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname like 'stripe\_%' and p.prosrc ~* '(net\.http|pg_net|http_post|notify|update\s+public\.(stripe_subscriptions|lia_attendances|deals))')
  and not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname like 'stripe\_%'
    and p.proname <> 'stripe_link_sale_reference' and p.prosrc ~* 'update\s+public\.stripe_payment_units'),
  'funções não chamam serviços externos nem tocam assinatura, lead ou negócio; só o vínculo comercial comprovado preenche campo vazio da unidade');

-- acesso
grant usage on schema t to anon, authenticated;
set role authenticated; set test.uid = '00000000-0000-0000-0000-0000000000ff';
select t.ok((select count(*) from public.stripe_invoice_ledger) = 0 and (select count(*) from public.stripe_invoice_daily) = 0
  and (select count(*) from public.stripe_price_map) = 0 and (select count(*) from public.stripe_reconciliation_log) = 0, 'usuário comum não lê a visão financeira');
do $$ begin
  begin perform public.stripe_reconcile_paid_invoices(); raise exception 'FALHOU: usuário comum executou a reconciliação'; exception when insufficient_privilege then null; end;
  begin perform public.stripe_resolve_lead('sub_A', 'cus_A'); raise exception 'FALHOU: usuário comum resolveu lead'; exception when insufficient_privilege then null; end;
  begin insert into public.stripe_price_map values ('p', 'p', 'exoplan', 'ativacao', 'x'); raise exception 'FALHOU: usuário comum gravou no mapa'; exception when insufficient_privilege then null; end;
  raise notice 'ok: usuário comum não executa a reconciliação nem altera o mapa';
end $$;
set test.uid = '00000000-0000-0000-0000-0000000000ad';
select t.ok((select count(*) from public.stripe_invoice_ledger) = 15 and (select sum(invoices) from public.stripe_invoice_daily) = 15 and (select count(*) from public.stripe_price_map) = 4, 'administrador lê a visão por dia, mês e produto');
reset role; set role anon;
do $$ begin
  begin perform 1 from public.stripe_invoice_ledger; raise exception 'FALHOU: visitante leu a visão'; exception when insufficient_privilege then null; end;
  begin perform 1 from public.stripe_invoice_daily; raise exception 'FALHOU: visitante leu o resumo'; exception when insufficient_privilege then null; end;
  begin perform 1 from public.stripe_reconciliation_log; raise exception 'FALHOU: visitante leu a auditoria'; exception when insufficient_privilege then null; end;
  begin perform public.stripe_unlinked_report(); raise exception 'FALHOU: visitante leu o relatório'; exception when insufficient_privilege then null; end;
  raise notice 'ok: visitante sem acesso';
end $$;
reset role;
