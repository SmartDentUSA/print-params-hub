-- BI Stripe e licenças por unidade. Continua no banco deixado por test.sql; fixtures sintéticas com datas de 2027-02.
\set ON_ERROR_STOP 1
\set L5 '''00000000-0000-0000-0000-000000000005'''
\set L6 '''00000000-0000-0000-0000-000000000006'''
\set L7 '''00000000-0000-0000-0000-000000000007'''
\set L8 '''00000000-0000-0000-0000-000000000008'''
\set LT '''00000000-0000-0000-0000-00000000000a'''
\set U1 '''00000000-0000-0000-0000-0000000000b1'''
\set U2 '''00000000-0000-0000-0000-0000000000b2'''
\set U3 '''00000000-0000-0000-0000-0000000000b3'''
\set U4 '''00000000-0000-0000-0000-0000000000b4'''
\set U5 '''00000000-0000-0000-0000-0000000000b5'''
\set DC_M '''price_1To7xiP8OI7c9pGRuXwGRziR'', ''prod_UnjQWYOkltyzYx'''
\set DC_A '''price_1TokbLP8OI7c9pGRVSJCiYKR'', ''prod_UoMzYlc4ToGrOU'''
\set EX_A '''price_1UL67qP8OI7c9pGR4iaV5RNr'', ''prod_VLnjPJjuF9LUb1'''
create function t.co(p_cs text, p_inv text, p_cus text) returns jsonb language sql as $$
  select jsonb_build_object('livemode', true, 'data', jsonb_build_object('object', jsonb_build_object('id', p_cs, 'object', 'checkout.session', 'invoice', p_inv, 'customer', p_cus, 'payment_status', 'paid'))) $$;
create function t.sub(p_sub text, p_cus text, p_status text, p_created timestamptz) returns jsonb language sql as $$
  select jsonb_build_object('livemode', true, 'created', extract(epoch from p_created)::bigint, 'data', jsonb_build_object('object',
    jsonb_build_object('id', p_sub, 'object', 'subscription', 'customer', p_cus, 'status', p_status, 'cancel_at_period_end', false))) $$;
create function t.fail(p_inv text, p_sub text, p_cus text, p_created timestamptz) returns jsonb language sql as $$
  select jsonb_build_object('livemode', true, 'created', extract(epoch from p_created)::bigint, 'data', jsonb_build_object('object',
    jsonb_build_object('id', p_inv, 'object', 'invoice', 'customer', p_cus, 'status', 'open', 'amount_due', 119900, 'attempt_count', 2,
      'billing_reason', 'subscription_cycle', 'parent', jsonb_build_object('subscription_details', jsonb_build_object('subscription', p_sub))))) $$;

insert into public.lia_attendances (id, merged_into, is_test, lead_status) values (:L5, null, false, 'ativo'), (:L6, null, false, 'ativo'), (:L7, :L5, false, 'merged'), (:L8, null, false, 'ativo');
insert into public.stripe_subscriptions (stripe_subscription_id, stripe_customer_id, lead_id, status, product, current_period_end) values
  ('sub_H', 'cus_H', :L5, 'active', null, '2027-03-05 15:00+00'),
  ('sub_J', 'cus_J', :L6, 'trialing', '1 × exoplan RMS + Guide Creator — Mensalidade RMS', null),
  ('sub_K', 'cus_K0', :L6, 'active', null, null),
  ('sub_M', 'cus_M', :L8, 'active', null, null);
insert into public.stripe_payment_units (id, lead_id, stripe_customer_id, charge_kind, ativacao_status, stripe_event_id, stripe_checkout_id, unit_index, unit_total, product_name, paid_at, ativacao_data, numero_rms) values
  (:U1, :L5, 'cus_U1', 'ativacao', 'Pendente', 'evt_cou1', 'cs_u1', 1, 3700, 'Exocad Ultimate Bundle (RMS) BRAZIL - Ativação e Implantação Inicial', '2027-02-01 15:00+00', '2027-02-01', 'RMS1'),
  (:U2, :L7, 'cus_H', 'mensalidade', null, null, null, 1, null, null, '2027-02-05 15:00+00', null, null),
  (:U3, :L6, 'cus_U3', 'ativacao', 'Concluída', 'evt_cou3', 'cs_u3', 1, 1299, 'Ativação e Implantação exoplan RMS + Guide Creator', '2027-02-02 15:00+00', '2027-02-10', 'RMS1'),
  (:U4, :L6, 'cus_U3', 'ativacao', 'Pendente', 'evt_cou3', 'cs_u3', 2, 1299, 'Ativação e Implantação exoplan RMS + Guide Creator', '2027-02-02 15:00+00', '2027-02-02', null),
  (:U5, :L5, 'cus_K', 'mensalidade', null, null, null, 1, null, null, '2027-02-06 15:00+00', null, null);
insert into public.stripe_webhook_events (event_id, event_type, lead_id, payload, processed_at) values
  ('evt_cou1', 'checkout.session.completed', :L5, t.co('cs_u1', 'in_u1', 'cus_U1'), '2027-02-01 15:00+00'),
  ('evt_cou3', 'checkout.session.completed', :L6, t.co('cs_u3', 'in_u3', 'cus_U3'), '2027-02-02 15:00+00'),
  ('evt_u1', 'invoice.paid', :L5, t.inv('in_u1', null, 'cus_U1', :DC_A, 'manual', 238983, 370000, 131017, '2027-02-01 15:00+00'), '2027-02-01 15:00+00'),
  ('evt_u3', 'invoice.paid', :L6, t.inv('in_u3', null, 'cus_U3', :EX_A, 'manual', 259800, 259800, 0, '2027-02-02 15:00+00'), '2027-02-02 15:00+00'),
  ('evt_h1', 'invoice.paid', :L5, t.inv('in_h1', 'sub_H', 'cus_H', :DC_M, 'subscription_create', 119900, 119900, 0, '2027-02-05 15:00+00'), '2027-02-05 15:00+00');
insert into public.lead_activity_log (lead_id, event_type, entity_type, entity_id, value_numeric, source_channel, event_data)
select lead_id, 'stripe_invoice_paid', 'stripe', payload->'data'->'object'->>'id', (payload->'data'->'object'->>'amount_paid')::numeric / 100, 'stripe', jsonb_build_object('stripe_event_id', event_id)
from public.stripe_webhook_events where event_id in ('evt_u1', 'evt_u3', 'evt_h1');
-- cobranças com lead e sem histórico: uma apta, uma cujo ID aponta para outro lead, uma de cadastro de teste
insert into public.stripe_webhook_events (event_id, event_type, lead_id, payload, error, processed_at) values
  ('evt_h2', 'invoice.paid', :L7, t.inv('in_h2', 'sub_H', 'cus_H', :DC_M, 'subscription_cycle', 119900, 119900, 0, '2027-02-20 15:00+00'), 'lead_auto_created_retroativo', '2027-02-20 15:00+00'),
  ('evt_x1', 'invoice.paid', :L6, t.inv('in_x1', 'sub_M', 'cus_M', :DC_M, 'subscription_cycle', 119900, 119900, 0, '2027-02-21 15:00+00'), null, '2027-02-21 15:00+00'),
  ('evt_x2', 'invoice.paid', :LT, t.inv('in_x2', null, 'cus_T9', :DC_A, 'manual', 100000, 100000, 0, '2027-02-22 15:00+00'), null, '2027-02-22 15:00+00');
-- ciclo de vida e falhas sem lead
insert into public.stripe_webhook_events (event_id, event_type, payload, error, processed_at) values
  ('evt_l1', 'customer.subscription.created', t.sub('sub_H', 'cus_H', 'incomplete', '2027-02-05 14:59+00'), 'lead_not_found_no_email', '2027-02-05 14:59+00'),
  ('evt_l2', 'customer.subscription.updated', t.sub('sub_H', 'cus_H', 'active', '2027-02-05 15:01+00'), 'lead_not_found_no_email', '2027-02-05 15:01+00'),
  ('evt_l3', 'customer.subscription.updated', t.sub('sub_H', 'cus_H', 'past_due', '2027-02-25 15:00+00'), 'lead_not_found_no_email', '2027-02-25 15:00+00'),
  ('evt_l4', 'customer.subscription.deleted', t.sub('sub_K', 'cus_K', 'canceled', '2027-02-26 15:00+00'), 'lead_not_found_no_email', '2027-02-26 15:00+00'),
  ('evt_l5', 'customer.subscription.updated', t.sub('sub_Q', 'cus_Q', 'active', '2027-02-26 16:00+00'), 'lead_not_found_no_email', '2027-02-26 16:00+00'),
  ('evt_l9', 'customer.subscription.updated', t.sub('sub_H', 'cus_H', 'active', '2027-02-27 15:00+00'), 'lead_not_found_no_email', '2027-02-27 15:00+00'),
  ('evt_f1', 'invoice.payment_failed', t.fail('in_f1', 'sub_H', 'cus_H', '2027-02-24 15:00+00'), 'lead_not_found_no_email', '2027-02-24 15:00+00'),
  ('evt_f2', 'invoice.payment_failed', t.fail('in_f2', 'sub_Q', 'cus_Q', '2027-02-24 16:00+00'), 'lead_not_found_no_email', '2027-02-24 16:00+00');

create table t.snap2 as select
  (select md5(string_agg(s::text, '|' order by s.id)) from public.stripe_subscriptions s) subs,
  (select md5(string_agg(u::text, '|' order by u.id)) from public.stripe_payment_units u) units,
  (select md5(string_agg(l::text, '|' order by l.id)) from public.lia_attendances l) leads,
  (select count(*) from public.lead_activity_log) acts;

-- família
select t.ok(public.stripe_family_of('Ativação e Implantação exoplan RMS + Guide Creator') = 'exoplan' and public.stripe_family_of('assinatura_mensal_dentalcad_ultimate_lab_bundle_rms') = 'dentalcad'
  and public.stripe_family_of('Exocad Ultimate Bundle (RMS) BRAZIL') = 'dentalcad' and public.stripe_family_of('RAYSHAPE Edge Mini') is null
  and public.stripe_family_of('') is null and public.stripe_family_of(null) is null, 'família pelo nome; vazio ou outro produto nunca vira família');

-- fatos por unidade
create table t.uf as select f from public.stripe_unit_facts() f;
select t.ok((select f->>'invoice_id' = 'in_u1' and (f->>'pago_unidade')::numeric = 2389.83 and (f->>'desconto_unidade')::numeric = 1310.17 and (f->>'valor_tabela_unidade')::numeric = 3700
  and f->>'family' = 'dentalcad' and f->>'paid_at_fonte' = 'fatura' from t.uf where f->>'unit_id' = :U1), 'unidade: valor pago e desconto reais da fatura, separados do valor de tabela');
select t.ok((select f->>'ativacao_data' is null and f->>'ativacao_prevista' = '2027-02-01' and (f->>'ativacao_prevista_igual_compra')::boolean and f->>'instalacao_data' is null from t.uf where f->>'unit_id' = :U1)
  and (select f->>'ativacao_data' = '2027-02-10' and f->>'ativacao_prevista' is null from t.uf where f->>'unit_id' = :U3), 'data da compra não vira data de ativação nem de instalação; só ativação concluída tem data técnica');
select t.ok((select (f->>'units_in_checkout')::int = 2 and (f->>'pago_unidade')::numeric = 1299 and f->>'family' = 'exoplan' from t.uf where f->>'unit_id' = :U4), 'checkout com duas unidades: valor pago dividido por unidade');
select t.ok((select f->>'assinatura_vinculo' = 'unica_no_lead' and f->>'assinatura_id' = 'sub_H' and (f->>'mensalidades_pagas')::int = 2 from t.uf where f->>'unit_id' = :U1)
  and (select f->>'assinatura_vinculo' = 'exata' and f->>'family' = 'dentalcad' and (f->>'placeholder')::boolean and f->>'canonical_lead' = :L5 and f->>'paid_at' is null from t.uf where f->>'unit_id' = :U2),
  'assinatura: exata só com o mesmo cliente Stripe; única no lead fica marcada como não provada por unidade; marcador de mensalidade não é pagamento');
select t.ok((select f->>'assinatura_vinculo' = 'unica_no_lead' and f->>'assinatura_id' = 'sub_J' and f->>'ultima_mensalidade_paga_em' is null from t.uf where f->>'unit_id' = :U3)
  and (select f->>'assinatura_vinculo' = 'sem_base' and f->>'family' is null and f->>'assinatura_id' is null from t.uf where f->>'unit_id' = :U5), 'mensalidade de uma família não é copiada para a outra; sem família, sem vínculo');
select t.ok((select (f->>'identificador_em_outro_lead')::boolean from t.uf where f->>'unit_id' = :U1) and (select (f->>'identificador_em_outro_lead')::boolean from t.uf where f->>'unit_id' = :U3)
  and (select not (f->>'identificador_em_outro_lead')::boolean from t.uf where f->>'unit_id' = :U4), 'mesmo Nº RMS em leads diferentes é sinalizado');
select t.ok((select j->>'lead_id' = :L5 and jsonb_array_length(j->'units') = 3 and jsonb_array_length(j->'payments') = 3 from (select public.stripe_lead_licenses(:L7) j) z)
  and (select jsonb_array_length(j->'units') = 2 and (select count(*) from jsonb_array_elements(j->'payments') p where p->>'invoice_id' = 'in_x1') = 1 from (select public.stripe_lead_licenses(:L6) j) z)
  and (select j->>'lead_id' is null and jsonb_array_length(j->'units') = 0 from (select public.stripe_lead_licenses(:LT) j) z), 'licenças do lead: cadastro unido resolve para o canônico; cadastro de teste não devolve nada');

-- ciclo de vida e falhas: ensaio
create table t.hdry as select public.stripe_reconcile_history_events(array['evt_l1','evt_l2','evt_l3','evt_l4','evt_l5','evt_f1','evt_f2']) as r;
select t.ok((select (r->>'evaluated')::int = 7 and (r->>'written')::int = 0 and r->'by_type_status'->>'customer.subscription.created:unique' = '1' and r->'by_type_status'->>'customer.subscription.updated:unique' = '2'
  and r->'by_type_status'->>'customer.subscription.deleted:conflict' = '1' and r->'by_type_status'->>'customer.subscription.updated:none' = '1'
  and r->'by_type_status'->>'invoice.payment_failed:unique' = '1' and r->'by_type_status'->>'invoice.payment_failed:none' = '1' from t.hdry)
  and (select count(*) from public.lead_activity_log) = (select acts from t.snap2), 'ensaio do ciclo de vida e das falhas: únicos, conflito e órfãos; nada gravado');
do $$ begin
  begin perform public.stripe_reconcile_history_events(null, false); raise exception 'FALHOU: gravou sem lista'; exception when others then if sqlerrm like 'FALHOU%' then raise; end if; end;
  begin perform public.stripe_reconcile_history_events((select array_agg('e' || g) from generate_series(1, 61) g), false); raise exception 'FALHOU: gravou lote grande'; exception when others then if sqlerrm like 'FALHOU%' then raise; end if; end;
  raise notice 'ok: ciclo de vida recusa gravação sem lista explícita ou com mais de 60 eventos';
end $$;
-- gravação
create table t.hw as select public.stripe_reconcile_history_events(array['evt_l1','evt_l2','evt_l3','evt_l4','evt_l5','evt_f1','evt_f2'], false) as r;
select t.ok((select (r->>'written')::int = 4 from t.hw)
  and (select count(*) = 2 and count(distinct dedupe_hash) = 2 and count(distinct event_data->>'stripe_event_id') = 2 and bool_and(lead_id = :L5 and value_numeric is null and entity_id = 'sub_H')
       from public.lead_activity_log where event_type = 'stripe_subscription_updated'), 'duas transições da mesma assinatura: dois registros distintos, por evento Stripe, sem valor');
select t.ok((select event_timestamp = '2027-02-25 15:00+00' and event_data->>'status' = 'past_due' and entity_name = 'Stripe: subscription updated — past_due' and event_data->>'activity_type' = 'subscription'
       from public.lead_activity_log where event_data->>'stripe_event_id' = 'evt_l3')
  and (select lead_id = :L5 and value_numeric is null and entity_id = 'in_f1' and event_data->>'stripe_subscription_id' = 'sub_H' and (event_data->>'amount_due')::numeric = 1199 and event_data->>'amount' is null
       from public.lead_activity_log where event_type = 'stripe_invoice_failed' and event_data->>'stripe_event_id' = 'evt_f1'), 'data real do evento; falha de cobrança entra sem valor pago');
select t.ok((select count(*) = 4 and bool_and(lead_id = :L5 and error = 'reconciled_by_stripe_ids') from public.stripe_webhook_events where event_id in ('evt_l1','evt_l2','evt_l3','evt_f1'))
  and (select count(*) = 3 and bool_and(lead_id is null and error = 'lead_not_found_no_email') from public.stripe_webhook_events where event_id in ('evt_l4','evt_l5','evt_f2'))
  and (select count(*) = 3 from public.stripe_reconciliation_log where action = 'linked_lifecycle') and (select count(*) = 1 and bool_and(invoice_id = 'in_f1' and amount_paid is null) from public.stripe_reconciliation_log where action = 'linked_failure'),
  'conflito e órfãos seguem em revisão; trilha de auditoria por evento');
select t.ok((select s.subs = (select md5(string_agg(x::text, '|' order by x.id)) from public.stripe_subscriptions x)
  and s.units = (select md5(string_agg(u::text, '|' order by u.id)) from public.stripe_payment_units u)
  and s.leads = (select md5(string_agg(l::text, '|' order by l.id)) from public.lia_attendances l) from t.snap2 s)
  and (select status = 'active' from public.stripe_subscriptions where stripe_subscription_id = 'sub_H'), 'evento antigo de ciclo de vida não muda o estado atual da assinatura, da unidade ou do lead');
create table t.hw2 as select public.stripe_reconcile_history_events(array['evt_l1','evt_l2','evt_l3','evt_l4','evt_l5','evt_f1','evt_f2'], false) as r;
select t.ok((select (r->>'written')::int = 0 and (r->>'evaluated')::int = 3 from t.hw2)
  and (select count(*) from public.lead_activity_log where event_type like 'stripe_subscription%' or event_type = 'stripe_invoice_failed') = 4, 'reexecução do ciclo de vida não duplica');
insert into public.lead_activity_log (lead_id, event_type, entity_type, entity_id, source_channel, dedupe_hash) values (:L5, 'stripe_subscription_updated', 'outro', 'x', 'stripe', md5('stripe_subscription_updated|event:evt_l9'));
do $$ begin
  begin perform public.stripe_reconcile_history_events(array['evt_l9'], false); raise exception 'FALHOU: vinculou ciclo de vida sem histórico';
  exception when others then if sqlerrm like 'FALHOU%' then raise; end if; end;
  if (select lead_id from public.stripe_webhook_events where event_id = 'evt_l9') is not null then raise exception 'FALHOU: vínculo de ciclo de vida ficou sem histórico'; end if;
  raise notice 'ok: registro descartado desfaz o vínculo do evento de ciclo de vida';
end $$;

-- cobrança com lead e sem histórico
create table t.bdry as select public.stripe_backfill_invoice_history(array['evt_h2','evt_x1','evt_x2','evt_h1']) as r;
select t.ok((select (r->>'evaluated')::int = 3 and r->'by_status'->'apto'->>'n' = '1' and (r->'by_status'->'apto'->>'amount')::numeric = 1199 and r->'by_status'->'conflito'->>'n' = '1'
  and r->'by_status'->'lead_invalido'->>'n' = '1' and (r->>'written')::int = 0 from t.bdry), 'histórico faltante: ensaio separa apto, conflito de ID e cadastro inválido');
create table t.bw as select public.stripe_backfill_invoice_history(array['evt_h2','evt_x1','evt_x2'], false) as r;
select t.ok((select (r->>'written')::int = 1 and (r->>'written_amount')::numeric = 1199 from t.bw)
  and (select count(*) = 1 and bool_and(lead_id = :L5 and value_numeric = 1199 and event_data->>'backfill_reason' = 'history_missing' and event_data->>'charge_type' = 'renovacao'
        and event_timestamp = '2027-02-20 15:00+00') from public.lead_activity_log where entity_id = 'in_h2' and event_type = 'stripe_invoice_paid')
  and not exists (select 1 from public.lead_activity_log where entity_id in ('in_x1', 'in_x2'))
  and (select lead_id = :L7 from public.stripe_webhook_events where event_id = 'evt_h2')
  and (select count(*) = 1 from public.stripe_reconciliation_log where action = 'history_added' and invoice_id = 'in_h2'), 'grava o registro único da cobrança no lead canônico; conflito e cadastro inválido ficam em revisão');
create table t.bw2 as select public.stripe_backfill_invoice_history(array['evt_h2','evt_x1','evt_x2'], false) as r;
select t.ok((select (r->>'evaluated')::int = 2 and (r->>'written')::int = 0 from t.bw2)
  and (select count(*) from public.lead_activity_log where entity_id = 'in_h2') = 1
  and (select reconciliation = 'conciliado' and history_rows = 1 from public.stripe_invoice_ledger where invoice_id = 'in_h2'), 'reexecução não cria segundo registro da mesma cobrança');

-- referência comercial (planilha)
insert into public.stripe_sale_references (id, source_doc, tab, row_number, sale_date, amount, seller_label) values
  ('00000000-0000-0000-0000-0000000000c1', 'Planilha sintética', 'Fev 27', 4, '2027-02-01', 2390, 'FULANA '),
  ('00000000-0000-0000-0000-0000000000c2', 'Planilha sintética', 'Fev 27', 5, '2027-02-03', 2390, 'BELTRANO'),
  ('00000000-0000-0000-0000-0000000000c3', 'Planilha sintética', 'Fev 27', 6, '2027-02-01', 2500, 'BELTRANO'),
  ('00000000-0000-0000-0000-0000000000c4', 'Planilha sintética', 'Fev 27', 7, '2027-02-02', 2598, 'BELTRANO'),
  ('00000000-0000-0000-0000-0000000000c5', 'Planilha sintética', 'Fev 27', 8, '2027-02-01', 2390, 'SICRANO');
select t.ok(public.stripe_link_sale_reference('00000000-0000-0000-0000-0000000000c2', :U1, 'in_u1', 'cs_u1')->>'reason' = 'data_diverge'
  and public.stripe_link_sale_reference('00000000-0000-0000-0000-0000000000c3', :U1, 'in_u1', 'cs_u1')->>'reason' = 'valor_diverge'
  and public.stripe_link_sale_reference('00000000-0000-0000-0000-0000000000c1', :U1, 'in_h1', 'cs_u1')->>'reason' = 'fatura_diverge_do_checkout'
  and public.stripe_link_sale_reference('00000000-0000-0000-0000-0000000000c1', :U1, 'in_u1', 'cs_outro')->>'reason' = 'checkout_diverge'
  and public.stripe_link_sale_reference('00000000-0000-0000-0000-0000000000c4', :U3, 'in_u3', 'cs_u3')->>'reason' = 'checkout_com_varias_unidades'
  and public.stripe_link_sale_reference('00000000-0000-0000-0000-0000000000c1', :U2, 'in_h1', null)->>'reason' = 'unidade_nao_e_ativacao',
  'referência comercial só vincula com checkout, fatura, data e valor conferindo, em unidade única de ativação');
select t.ok((select r->>'ok' = 'true' and r->'filled' = '["data_venda", "vendedor_informado"]'::jsonb from (select public.stripe_link_sale_reference('00000000-0000-0000-0000-0000000000c1', :U1, 'in_u1', 'cs_u1') r) z)
  and (select data_venda is null and vendedor_informado is null from public.stripe_payment_units where id = :U1), 'ensaio do vínculo comercial não grava');
update public.stripe_payment_units set stripe_seller_id = '77' where id = :U1;
create table t.lk as select public.stripe_link_sale_reference('00000000-0000-0000-0000-0000000000c1', :U1, 'in_u1', 'cs_u1', false) as r;
select t.ok((select r @> '{"ok": true, "has_seller_id": true}'::jsonb from t.lk)
  and (select data_venda = '2027-02-01' and vendedor_informado = 'FULANA' and data_venda_fonte = 'planilha:Planilha sintética:Fev 27:L4' and vendedor_fonte = data_venda_fonte
        and stripe_seller_id = '77' and ativacao_status = 'Pendente' and ativacao_data = '2027-02-01' and paid_at = '2027-02-01 15:00+00' from public.stripe_payment_units where id = :U1)
  and (select status = 'vinculado' and unit_id = :U1 and lead_id = :L5 and invoice_id = 'in_u1' from public.stripe_sale_references where id = '00000000-0000-0000-0000-0000000000c1'),
  'vínculo grava data da venda e rótulo do vendedor com a fonte; vendedor já definido, pagamento e ativação ficam como estavam');
select t.ok((select count(*) = 4 and bool_and(source = 'planilha:Planilha sintética:Fev 27:L4' and actor is null) from public.stripe_unit_field_audit where unit_id = :U1 and field in ('data_venda','data_venda_fonte','vendedor_informado','vendedor_fonte')),
  'cada campo preenchido fica na auditoria com a fonte');
create table t.lk2 as select public.stripe_link_sale_reference('00000000-0000-0000-0000-0000000000c5', :U1, 'in_u1', 'cs_u1', false) as r;
select t.ok((select r->>'reason' = 'unidade_ja_vinculada' from t.lk2)
  and (select vendedor_informado = 'FULANA' from public.stripe_payment_units where id = :U1)
  and (select status = 'revisao' and unit_id is null from public.stripe_sale_references where id = '00000000-0000-0000-0000-0000000000c5'), 'segunda linha para a mesma unidade fica em revisão, sem sobrescrever');
select t.ok((select f->>'data_venda' = '2027-02-01' and f->>'vendedor_informado' = 'FULANA' and f->>'stripe_seller_id' = '77' and f->>'paid_at' = '2027-02-01T15:00:00+00:00' from public.stripe_unit_facts(:L5) f where f->>'unit_id' = :U1),
  'data da venda aparece separada da data do pagamento');
-- edição manual auditada
set test.uid = '00000000-0000-0000-0000-0000000000ad';
update public.stripe_payment_units set id_dongle = 'DG-9', instalacao_data = '2027-02-15', instalacao_fonte = 'informado pela equipe' where id = :U4;
reset test.uid;
select t.ok((select count(*) = 3 and bool_and(source = 'edicao_manual' and actor = '00000000-0000-0000-0000-0000000000ad') from public.stripe_unit_field_audit where unit_id = :U4)
  and (select f->>'instalacao_data' = '2027-02-15' and f->>'ativacao_data' is null from public.stripe_unit_facts(:L6) f where f->>'unit_id' = :U4), 'edição manual fica auditada com o autor; instalação é campo próprio');

-- indicadores (administrador)
set test.uid = '00000000-0000-0000-0000-0000000000ad';
create table t.bi as select public.stripe_bi_overview('2027-02-01', '2027-02-28') as r;
reset test.uid;
select t.ok((select (select (x->>'amount_paid')::numeric = 3389.83 and (x->>'nominal_amount')::numeric = 4700 and (x->>'discount_amount')::numeric = 1310.17 and (x->>'invoices')::int = 2 and (x->>'with_checkout')::int = 1
               from jsonb_array_elements(r->'by_type') x where x->>'family' = 'dentalcad' and x->>'charge_type' = 'ativacao')
  and (select (x->>'amount_paid')::numeric = 1199 and (x->>'invoices')::int = 1 from jsonb_array_elements(r->'by_type') x where x->>'family' = 'dentalcad' and x->>'charge_type' = 'primeira_mensalidade')
  and (select (x->>'amount_paid')::numeric = 2398 and (x->>'invoices')::int = 2 from jsonb_array_elements(r->'by_type') x where x->>'family' = 'dentalcad' and x->>'charge_type' = 'renovacao')
  and (select (x->>'amount_paid')::numeric = 2598 from jsonb_array_elements(r->'by_type') x where x->>'family' = 'exoplan' and x->>'charge_type' = 'ativacao') from t.bi),
  'indicadores: valor baixado por cobrança única, nominal e desconto separados; checkout não soma');
select t.ok((select (select (x->>'invoices')::int = 2 and (x->>'amount_paid')::numeric = 2199 from jsonb_array_elements(r->'review') x where x->>'reconciliation' = 'sem_historico')
  and (r->'failures'->>'events')::int = 2 and (r->'failures'->>'linked')::int = 1 and (r->'failures'->>'unlinked')::int = 1
  and (select (x->>'linked')::int = 2 and (x->>'unlinked')::int = 2 from jsonb_array_elements(r->'lifecycle') x where x->>'event_type' = 'customer.subscription.updated')
  and (select (x->>'valor_tabela')::numeric = 3700 and (x->>'units')::int = 1 from jsonb_array_elements(r->'units_nominal') x where x->>'family' = 'dentalcad')
  and (select (x->>'rows')::int = 1 and (x->>'amount')::numeric = 2390 from jsonb_array_elements(r->'sheet') x where x->>'status' = 'vinculado')
  and (select (x->>'rows')::int = 4 from jsonb_array_elements(r->'sheet') x where x->>'status' = 'revisao') from t.bi),
  'indicadores: pendências ficam à vista sem sair do valor baixado; falhas e ciclo de vida separados dos pagamentos; planilha à parte');
select t.ok((select (select (x->>'units')::int >= 1 and (x->>'data_venda')::int = 1 and (x->>'vendedor')::int = 1 and (x->>'numero_rms')::int = 1 and (x->>'pagamento_comprovado')::int = 1
               from jsonb_array_elements(r->'coverage') x where x->>'family' = 'dentalcad' and x->>'charge_kind' = 'ativacao')
  and (select (x->>'placeholders')::int >= 1 from jsonb_array_elements(r->'coverage') x where x->>'family' = 'dentalcad' and x->>'charge_kind' = 'mensalidade')
  and (select (x->>'id_dongle')::int = 1 and (x->>'instalacao_data')::int = 1 and (x->>'ativacao_concluida')::int = 1 from jsonb_array_elements(r->'coverage') x where x->>'family' = 'exoplan' and x->>'charge_kind' = 'ativacao') from t.bi),
  'cobertura de preenchimento por produto e campo');

-- acesso
set role authenticated; set test.uid = '00000000-0000-0000-0000-0000000000ff';
select t.ok((select count(*) from public.stripe_sale_references) = 0 and (select count(*) from public.stripe_unit_field_audit) = 0, 'usuário comum não lê referências comerciais nem auditoria');
do $$ begin
  begin perform public.stripe_bi_overview(); raise exception 'FALHOU: usuário comum leu os indicadores'; exception when insufficient_privilege then null; end;
  begin perform public.stripe_bi_units(); raise exception 'FALHOU: usuário comum leu as unidades derivadas'; exception when insufficient_privilege then null; end;
  if (select count(*) from public.stripe_unit_facts()) <> 0 then raise exception 'FALHOU: usuário comum leu os fatos das unidades'; end if;
  begin perform public.stripe_lead_licenses('00000000-0000-0000-0000-000000000005'); raise exception 'FALHOU: usuário comum leu licenças'; exception when insufficient_privilege then null; end;
  begin perform public.stripe_reconcile_history_events(); raise exception 'FALHOU: usuário comum executou o ciclo de vida'; exception when insufficient_privilege then null; end;
  begin perform public.stripe_backfill_invoice_history(); raise exception 'FALHOU: usuário comum executou o histórico faltante'; exception when insufficient_privilege then null; end;
  begin perform public.stripe_link_sale_reference(gen_random_uuid(), gen_random_uuid(), 'a', 'b'); raise exception 'FALHOU: usuário comum vinculou referência'; exception when insufficient_privilege then null; end;
  begin insert into public.stripe_sale_references (source_doc, tab, row_number) values ('x', 'y', 1); raise exception 'FALHOU: usuário comum gravou referência'; exception when insufficient_privilege then null; end;
  raise notice 'ok: usuário comum não lê indicadores, licenças nem executa conciliações';
end $$;
set test.uid = '00000000-0000-0000-0000-0000000000ad';
select t.ok(jsonb_array_length(public.stripe_bi_units()) >= 5 and (select count(*) from public.stripe_sale_references) = 5 and (select count(*) from public.stripe_unit_field_audit) >= 7, 'administrador lê unidades derivadas, referências e auditoria');
reset role; reset test.uid; set role anon;
do $$ begin
  begin perform public.stripe_bi_overview(); raise exception 'FALHOU: visitante leu os indicadores'; exception when insufficient_privilege then null; end;
  begin perform public.stripe_bi_units(); raise exception 'FALHOU: visitante leu as unidades'; exception when insufficient_privilege then null; end;
  begin perform 1 from public.stripe_sale_references; raise exception 'FALHOU: visitante leu referências'; exception when insufficient_privilege then null; end;
  begin perform 1 from public.stripe_unit_field_audit; raise exception 'FALHOU: visitante leu auditoria'; exception when insufficient_privilege then null; end;
  begin perform public.stripe_lead_licenses('00000000-0000-0000-0000-000000000005'); raise exception 'FALHOU: visitante leu licenças'; exception when insufficient_privilege then null; end;
  raise notice 'ok: visitante sem acesso ao BI, às licenças e às referências';
end $$;
reset role;
