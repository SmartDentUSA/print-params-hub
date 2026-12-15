#!/usr/bin/env bash
# Sonda de acesso sem login (somente leitura). Uso: bash supabase/tests/anon-access-probe.sh
# Falha (exit 1) se algo que deve estar fechado responder 200, ou se algo público deixar de responder.
set -u
U="${SUPABASE_URL:-https://okeogjgqijbfkudfjadz.supabase.co}"
K="${SUPABASE_ANON_KEY:-$(grep -o 'VITE_SUPABASE_PUBLISHABLE_KEY="\?[^"]*' .env | sed 's/.*="\?//')}"
H=(-H "apikey: $K" -H "Authorization: Bearer $K" -H "Content-Type: application/json")
fail=0
code(){ curl -s -m 40 -o /dev/null -w "%{http_code}" "${H[@]}" "$@"; }
expect(){ local want="$1" name="$2"; shift 2; local got; got=$(code "$@"); if [[ "$want" == "closed" && "$got" == 2* ]] || [[ "$want" == "open" && "$got" != 2* ]]; then echo "FALHA  $name → HTTP $got (esperado: $want)"; fail=1; else echo "ok     $name → HTTP $got"; fi; }
EV=1987fd7b-7a9f-4e57-975f-b3330ae3a133
# Eventos
expect closed "indicadores antigos do evento" -X POST "$U/rest/v1/rpc/fn_event_lead_stats_legacy" -d "{\"p_event_id\":\"$EV\"}"
expect closed "indicadores do card" -X POST "$U/rest/v1/rpc/fn_event_lead_stats" -d "{\"p_event_id\":\"$EV\"}"
expect closed "indicadores extras" -X POST "$U/rest/v1/rpc/fn_event_extra_stats" -d "{\"p_event_id\":\"$EV\"}"
expect closed "pasta do Drive do evento" "$U/rest/v1/smartops_events?select=drive_folder_url&limit=1"
expect closed "todas as colunas do evento" "$U/rest/v1/smartops_events?select=*&limit=1"
expect closed "foto de palestrante" -X POST "$U/rest/v1/rpc/fn_sync_speaker_photo" -d '{"p_professional_id":null,"p_name":"__x__","p_photo":""}'
expect closed "infraestrutura (leitura)" -X POST "$U/rest/v1/rpc/fn_event_infrastructure_internal" -d "{\"p_event_id\":\"$EV\"}"
expect closed "infraestrutura (painel)" -X POST "$U/functions/v1/event-infrastructure" -d "{\"action\":\"get\",\"event_id\":\"$EV\"}"
for t in smartops_event_phases smartops_event_planning smartops_event_provisioning_log smartops_event_resource_status smartops_event_slug_aliases; do expect closed "tabela $t" "$U/rest/v1/$t?select=*&limit=1"; done
expect open "TV e agenda (campos públicos)" "$U/rest/v1/smartops_events?select=id,name,slug,location,company_stand,start_date,end_date,event_logo_url,instagram_handle,speakers&is_active=eq.true&limit=1"
expect open "página de eventos" "$U/rest/v1/smartops_events?select=id,name,country,start_date,end_date,location,company_stand,website_url,cover_image_url,cover_image_pt,cover_image_en,cover_image_es&limit=1"
# Fora dos eventos
for v in vw_lia_attendances_enriched v_lead_timeline v_bi_performance_vendedor vw_vendas_ganhas v_tldv_meeting_repository v_workflow_portfolio _bkp_empresa_endereco_20261209 landing_html_backup; do expect closed "leitura $v" "$U/rest/v1/$v?select=*&limit=1"; done
expect closed "consulta de relatórios" -X POST "$U/rest/v1/rpc/fn_query_bi_view" -d '{"p_view":"v_bi_performance_vendedor"}'
expect closed "contexto do lead" -X POST "$U/rest/v1/rpc/fn_get_lead_context" -d '{"p_lead_id":"00000000-0000-0000-0000-000000000000"}'
expect closed "cofre" -X POST "$U/rest/v1/rpc/fn_test_vault_access" -d '{}'
expect open "turmas com vagas" "$U/rest/v1/v_turmas_com_vagas?select=*&limit=1"
expect open "cores de resina" -X POST "$U/rest/v1/rpc/kb_catalog_resin_colors" -d '{}'
expect open "sorteio público" -X POST "$U/rest/v1/rpc/fn_public_raffle" -d '{"p_slug":"x"}'
# Rastreio dos eventos e comunidade BEYOND DIGITAL
for t in event_tracked_links event_link_clicks event_touchpoints smartops_form_versions beyond_digital_settings beyond_digital_terms beyond_digital_members beyond_digital_participations beyond_digital_media; do expect closed "tabela $t" "$U/rest/v1/$t?select=*&limit=1"; done
expect closed "links do evento (painel)" -X POST "$U/functions/v1/event-tracking" -d "{\"action\":\"overview\",\"event_id\":\"$EV\"}"
expect closed "receita por evento" -X POST "$U/rest/v1/rpc/fn_event_attribution_core" -d '{}'
expect closed "registro de interação" -X POST "$U/rest/v1/rpc/fn_event_record_touchpoint_internal" -d '{"p":{}}'
expect closed "criação de links" -X POST "$U/rest/v1/rpc/fn_event_create_tracked_links_internal" -d '{}'
expect closed "curadoria da comunidade" -X POST "$U/functions/v1/beyond-digital" -d "{\"action\":\"admin_overview\",\"event_id\":\"$EV\"}"
expect closed "publicar a comunidade" -X POST "$U/functions/v1/beyond-digital" -d "{\"action\":\"admin_publish\",\"event_id\":\"$EV\",\"published\":true}"
expect closed "participar antes da publicação" -X POST "$U/functions/v1/beyond-digital" -d '{"action":"participate","name":"Sonda Teste","phone":"11999990000","email":"sonda@example.com","story":"x","consent":true,"term_version":1}'
expect open "página da comunidade (contexto público)" -X POST "$U/functions/v1/beyond-digital" -d '{"action":"context"}'
exit $fail
