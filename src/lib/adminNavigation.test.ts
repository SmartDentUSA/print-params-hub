import { test } from "node:test";
import assert from "node:assert/strict";
import { sectionSearchParams } from "./adminNavigation";

test("opening Copilot removes CRM state while preserving other URL filters", () => {
  const previous = new URLSearchParams("crm_tab=agentes&crm_agent_tab=perfil&crm_owner=seller&crm_dash_period=7&tab=copilot");
  const next = sectionSearchParams(previous, "so-copilot", "perfil");
  assert.equal(next.toString(), "tab=copilot&sub=perfil");
  assert.equal(previous.get("crm_tab"), "agentes");
});

test("sidebar navigation outside CRM clears even legacy deal filters", () => {
  assert.equal(sectionSearchParams(new URLSearchParams("crm_tab=vendedores&crm_deal=123&crm_pipeline=18784"), "so-equipe").toString(), "");
});

test("opening CRM retains its direct-link selected tab", () => {
  assert.equal(sectionSearchParams(new URLSearchParams("crm_tab=agentes&crm_agent_tab=perfil"), "so-crm").toString(), "crm_tab=agentes&crm_agent_tab=perfil");
});