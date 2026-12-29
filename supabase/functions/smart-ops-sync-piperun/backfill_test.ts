import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { appendHistory, checkedPhone, dealFiles, findLeadByCodes, findLeadByContact, historyTimeline, samePersonName } from "./backfill.ts";
Deno.test("carga não perde negócios, propostas nem itens com resposta vazia", () => {
  const old = [{ deal_id: "1", updated_at: "2026-12-20", proposals: [{ id: 10, items: [{ item_id: "a", nome: "Scanner" }] }] }, { deal_id: "2", notes_text: "Antiga" }];
  const result = appendHistory(old, { deal_id: "1", updated_at: "2026-12-21", proposals: [{ id: 10, items: [] }, { id: 11, items: [] }] });
  assertEquals(result.length, 2); assertEquals(result[0].proposals.length, 2);
  assertEquals(result[0].proposals[0].items[0].nome, "Scanner"); assertEquals(result[1], old[1]);
});
Deno.test("snapshot antigo não regride situação e propostas não duplicam por ID", () => {
  const result = appendHistory([{ deal_id: "1", status: "ganha", updated_at: "2026-12-20", proposals: [{ id: 10, items: [] }] }],
    { deal_id: "1", status: "aberta", updated_at: "2026-12-19", proposals: [{ id: 10, items: [{ item_id: "a" }] }] });
  assertEquals(result[0].status, "ganha"); assertEquals(result[0].proposals.length, 1); assertEquals(result[0].proposals[0].items.length, 1);
});
Deno.test("telefone com letras ou vários números é recusado; formatação normal é aceita", () => {
  assertEquals(checkedPhone("(16) 99750-1531"), "+5516997501531");
  assertEquals(checkedPhone("16 9750-1531"), "+5516997501531");
  assertEquals(checkedPhone("(16) 3419-4735"), "+551634194735");
  assertEquals(checkedPhone("+1 415 555-2671"), "+14155552671");
  assertEquals(checkedPhone("abc5516997501531"), null);
  assertEquals(checkedPhone("+55062985577858"), null);
  assertEquals(checkedPhone("16997501531 / 16997501532"), null);
});
Deno.test("notas e atividades guardam data real e texto completo", () => {
  const rows = historyTimeline("lead", { id: 1, activities: [{ id: 2, title: "Reunião", created_at: "2020-01-01 10:00:00" }],
    notes: [{ id: 2, text: "a".repeat(5000), created_at: "2020-02-01 10:00:00" }, { id: 3, text: "Sem data" }] });
  assertEquals(rows.length, 2); assertEquals(rows[1].entity_type, "piperun_note");
  assertEquals(rows[1].event_timestamp, "2020-02-01T10:00:00.000Z"); assertEquals(rows[1].event_data.comment.length, 5000);
});

Deno.test("salvamento concorrente usa versão curta e relê sem perder outro negócio", async () => {
  const { saveBackfill } = await import("./backfill.ts");
  let row: any = { id: "lead", updated_at: "v1", piperun_deals_history: [{ deal_id: "1", proposals: [] }] };
  let attempts = 0;
  const db: any = {
    rpc: async () => ({ error: null }),
    from: (table: string) => {
      let patch: any = null, expected: string | null = null;
      const q: any = {
        select: () => q, is: () => q,
        eq: (column: string, value: any) => { if (column === "updated_at") expected = value; if (column === "piperun_deals_history") throw new Error("histórico não pode ir na URL"); return q; },
        update: (value: any) => { patch = value; return q; },
        maybeSingle: async () => ({ data: { proposals: [{ id: 10, items: [{ item_id: "a" }] }] }, error: null }),
        single: async () => ({ data: { ...row }, error: null }),
        then: (resolve: any) => {
          if (table !== "lia_attendances" || !patch) throw new Error("consulta inesperada");
          attempts++;
          if (attempts === 1) {
            row = { ...row, updated_at: "v2", piperun_deals_history: [...row.piperun_deals_history, { deal_id: "2", notes_text: "Preservar" }] };
          }
          const ok = expected === row.updated_at;
          if (ok) row = { ...row, ...patch, updated_at: "v3" };
          resolve({ data: ok ? [{ id: "lead" }] : [], error: null });
        },
      };
      return q;
    },
  };
  await saveBackfill(db, "lead", { deal_id: "1", proposals: [] }, { id: "1" });
  assertEquals(attempts, 2);
  assertEquals(row.piperun_deals_history.map((d: any) => d.deal_id), ["1", "2"]);
  assertEquals(row.piperun_deals_history[0].proposals[0].items[0].item_id, "a");
});

Deno.test("negócio antigo entra na frente e não vira o último movimento do lead", () => {
  assertEquals(appendHistory([{ deal_id: "9", status: "aberta" }], { deal_id: "1", status: "ganha" }).map((d) => d.deal_id), ["1", "9"]);
});

Deno.test("sincronização comum não apaga o arquivo salvo pela carga", async () => {
  const { upsertDealHistory } = await import("../_shared/piperun-field-map.ts");
  const old = [{ deal_id: "1", status: "aberta", backfill_archive_v1: true, notes: [{ id: 1 }], files: [{ id: 2 }], proposals_raw: [{ id: 3 }] }];
  const [d] = upsertDealHistory(old, { deal_id: "1", status: "ganha", proposals: [] } as any) as any[];
  assertEquals([d.status, d.backfill_archive_v1, d.notes.length, d.files.length, d.proposals_raw.length], ["ganha", true, 1, 1, 1]);
});

Deno.test("anexos: só endereços do PipeRun e proposta sem PDF repetido", () => {
  const files = dealFiles({ id: 5, files: [
    { id: 1, name: "a.pdf", url_resource: "https://assets.pipe.run/account/1/proposal-document/77/a.pdf", created_at: "2026-01-01 10:00:00" },
    { id: 2, name: "x", url: "https://pipe.run.evil.com/x" }],
    proposals: [{ id: 77, name: "P77", url: "https://assets.pipe.run/p/77.pdf" }, { id: 78, name: "P78", url: "https://assets.pipe.run/p/78.pdf" }] });
  assertEquals(files.map((f) => f.file_key), ["file:1", "proposal:78"]);
});

/** Banco mínimo em memória com os filtros usados pela resolução de identidade. */
function fakeDb(leads: any[], deals: any[] = []): any {
  return {
    rpc: async (_: string, p: any) => ({ data: leads.find((l) => !l.merged_into && l.email === p.p_email)?.id ?? null, error: null }),
    from: (table: string) => {
      let out = table === "deals" ? deals : leads;
      const q: any = { select: () => q, order: () => q, limit: () => q,
        eq: (c: string, v: any) => { out = out.filter((r) => String(r[c]) === String(v)); return q; },
        is: (c: string, v: any) => { out = out.filter((r) => (r[c] ?? null) === v); return q; },
        then: (ok: any) => ok({ data: out, error: null }) };
      return q;
    },
  };
}
const who = { dealId: "1", personId: null, companyId: null, hash: null };

Deno.test("vínculo por código vence e segue a ficha unida até a atual", async () => {
  const db = fakeDb([{ id: "a", merged_into: "b" }, { id: "b" }, { id: "c", pessoa_piperun_id: 7 }], [{ piperun_deal_id: "1", lead_id: "a" }]);
  assertEquals((await findLeadByCodes(db, { ...who, personId: 7 }))?.id, "b");
  assertEquals((await findLeadByCodes(db, { ...who, dealId: "2", personId: 7 }))?.id, "c");
  assertEquals(await findLeadByCodes(db, { ...who, dealId: "3" }), null);
});

Deno.test("empresa, telefone ou primeiro nome iguais não unem pessoas", async () => {
  const db = fakeDb([{ id: "a", nome: "Maria Souza", email: "contato@x.com", telefone_normalized: "+5516997501531", pessoa_piperun_id: 1, empresa_piperun_id: 50 }]);
  const maria = { ...who, personId: 2, companyId: 50, personName: "Maria Lima", personEmail: "contato@x.com", phone: "+5516997501531" };
  assertEquals(await findLeadByContact(db, maria), null);
  assertEquals((await findLeadByContact(db, { ...maria, personName: "MARIA  SOUZA" }))?.id, "a"); // cadastro repetido no PipeRun
  assertEquals(await findLeadByContact(db, { ...who, companyId: 50, companyEmail: "outro@x.com" }), null);
  assertEquals((await findLeadByContact(db, { ...who, companyId: 50, companyEmail: "contato@x.com" }))?.id, "a");
  assertEquals(await findLeadByContact(db, { ...who, companyId: 51, companyEmail: "contato@x.com" }), null);
  assertEquals([samePersonName("Maria", "Maria"), samePersonName("José da Silva", "jose da silva")], [false, true]);
});
