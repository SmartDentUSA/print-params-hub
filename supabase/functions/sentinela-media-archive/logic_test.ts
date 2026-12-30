// Testes sintéticos: nenhum dado real, nenhuma chamada a banco, Drive, WhatsApp ou transcrição.
import { assert, assertEquals } from "jsr:@std/assert@1";
import {
  classifyTranscript, declaredShaHex, decideTimeline, type Deps, fileName, folderIsRestricted, type MediaRow, parseManifest, processMedia,
  retryTranscript, sha256Hex, type Source, type TimelineCandidate, timelineEvent, timelineOutcome, verifyProof,
} from "./logic.ts";

const b64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
const hexToB64 = (hex: string) => b64(new Uint8Array(hex.match(/../g)!.map((h) => parseInt(h, 16))));
const AUDIO = new Uint8Array(4000).map((_, i) => (i * 7) % 251);
const row = (over: Partial<MediaRow> = {}): MediaRow => ({
  id: "a1", message_row_id: "m1", stable_key: "g@g.us|MSG1|audio|0", instance_name: "teste", group_jid: "120363000000000001@g.us",
  group_name: "Grupo de teste 16 99999-0000", message_id: "3EB0ABCDEF1234567890", media_type: "audio", message_at: "2026-12-28T17:32:05.000Z", attempts: 1, ...over,
});
async function source(bytes = AUDIO, over: Partial<Source> = {}): Promise<Source> {
  return { base64: b64(bytes), b64_chars: 100, declared_sha256: hexToB64(await sha256Hex(bytes)), mimetype: "audio/ogg; codecs=opus", seconds: 12, caption: null, file_name: null, key: { id: "MSG1" }, ...over };
}
function world(src: Source | null, over: Partial<Deps> = {}) {
  const saved: Record<string, Record<string, unknown>> = {};
  const drive = new Map<string, Uint8Array>();
  const calls = { upload: 0, transcribe: 0, evolution: 0 };
  const deps: Deps = {
    now: () => new Date("2026-12-29T10:00:00Z"),
    source: () => Promise.resolve(src),
    evolution: () => { calls.evolution++; return Promise.resolve(null); },
    findStoredByHash: () => Promise.resolve(null),
    upload: (_r, name, bytes) => { calls.upload++; const id = `file${calls.upload}`; drive.set(id, bytes); return Promise.resolve({ fileId: id, folderId: `pasta:${name.slice(0, 10)}` }); },
    download: (id) => Promise.resolve(drive.get(id)!),
    findTranscriptByHash: () => Promise.resolve(null),
    transcribe: () => { calls.transcribe++; return Promise.resolve({ text: "bom dia, quero saber o prazo de entrega da resina por favor" }); },
    save: (id, patch) => { saved[id] = { ...(saved[id] ?? {}), ...patch }; return Promise.resolve(); },
    ...over,
  };
  return { deps, saved, drive, calls };
}

Deno.test("áudio: confere o hash, guarda, restaura do Drive e transcreve", async () => {
  const w = world(await source());
  const p = await processMedia(row(), w.deps);
  assertEquals(p.status, "stored");
  assertEquals(p.sha256_original, await sha256Hex(AUDIO));
  assertEquals(p.sha256_restored, p.sha256_original);
  assertEquals(p.transcript_status, "done");
  assertEquals(p.extension, "ogg");
  assertEquals(p.size_bytes, 4000);
  assertEquals(w.calls, { upload: 1, transcribe: 1, evolution: 0 });
});

Deno.test("nome do arquivo usa horário de Brasília e nunca expõe telefone", () => {
  const n = fileName(row(), "ogg");
  assertEquals(n, "2026-12-28 14h32m05 BRT | Grupo de teste | audio | 1234567890.ogg");
});

Deno.test("hash divergente nunca é guardado e fica para nova tentativa", async () => {
  const src = await source(AUDIO, { declared_sha256: hexToB64("00".repeat(32)) });
  const w = world(src);
  const p = await processMedia(row(), w.deps);
  assertEquals(p.status, "failed");
  assertEquals(p.last_error, "hash divergente do conteúdo recebido");
  assert(p.next_attempt_at);
  assertEquals(w.calls.upload, 0);
  assertEquals(w.calls.evolution, 1); // tentou buscar o original no WhatsApp antes de desistir
});

Deno.test("conteúdo embutido sem hash de origem não serve como prova", async () => {
  const w = world(await source(AUDIO, { declared_sha256: null }));
  const p = await processMedia(row(), w.deps);
  assertEquals([p.status, p.next_attempt_at, w.calls.upload], ["unrecoverable", null, 0]);
});

Deno.test("mídia ausente: tenta de novo e só na 3ª tentativa vira pendência permanente", async () => {
  const src = await source(AUDIO, { base64: null, b64_chars: null });
  const first = await processMedia(row({ attempts: 1 }), world(src).deps);
  assertEquals(first.status, "failed");
  assert(first.next_attempt_at);
  const third = await processMedia(row({ attempts: 3 }), world(src).deps);
  assertEquals([third.status, third.next_attempt_at], ["unrecoverable", null]);
});

Deno.test("mídia ausente recuperada do WhatsApp só vale com o mesmo hash", async () => {
  const src = await source(AUDIO, { base64: null, b64_chars: null });
  const good = world(src, { evolution: () => Promise.resolve({ bytes: AUDIO, mime: "audio/ogg" }) });
  assertEquals((await processMedia(row(), good.deps)).bytes_source, "whatsapp_conferido");
  const bad = world(src, { evolution: () => Promise.resolve({ bytes: new Uint8Array(4000), mime: "audio/ogg" }) });
  assertEquals((await processMedia(row(), bad.deps)).status, "failed");
});

Deno.test("mídia ausente com cópia idêntica já guardada é restaurável por referência, sem novo envio", async () => {
  const sha = await sha256Hex(AUDIO);
  const w = world(await source(AUDIO, { base64: null, b64_chars: null }), {
    findStoredByHash: () => Promise.resolve({ id: "a0", drive_file_id: "fileX", drive_folder_id: "p", file_name: "n.ogg", sha256_restored: sha, restored_verified_at: "2026-12-28T00:00:00Z", size_bytes: 4000 }),
  });
  const p = await processMedia(row({ id: "a3" }), w.deps);
  assertEquals([p.status, p.dedup_of, p.bytes_source, p.sha256_original, p.transcript_status, w.calls.upload], ["stored", "a0", "copia_identica_conferida", sha, "pending", 0]);
});

Deno.test("arquivo grande demais fica preservado como pendência", async () => {
  const w = world(await source(AUDIO, { base64: null, b64_chars: 30_000_000 }));
  assertEquals((await processMedia(row({ media_type: "video" }), w.deps)).status, "too_large");
});

Deno.test("duplicata: arquivo idêntico reaproveita o já guardado, sem novo envio", async () => {
  const sha = await sha256Hex(AUDIO);
  const w = world(await source(), {
    findStoredByHash: () => Promise.resolve({ id: "a0", drive_file_id: "fileX", drive_folder_id: "p", file_name: "n.ogg", sha256_restored: sha, restored_verified_at: "2026-12-28T00:00:00Z" }),
    findTranscriptByHash: () => Promise.resolve({ id: "a0", transcript: "texto já transcrito", transcript_status: "done", transcript_language: "pt" }),
  });
  const p = await processMedia(row({ id: "a2" }), w.deps);
  assertEquals([p.status, p.dedup_of, p.drive_file_id, p.transcript, p.transcript_reused_from], ["stored", "a0", "fileX", "texto já transcrito", "a0"]);
  assertEquals(w.calls, { upload: 0, transcribe: 0, evolution: 0 });
});

Deno.test("falha do Drive: nada é marcado como guardado e há nova tentativa com espera", async () => {
  const w = world(await source(), { upload: () => Promise.reject(new Error("Drive upload 503")) });
  const p = await processMedia(row({ attempts: 2 }), w.deps);
  assertEquals(p.status, "failed");
  assertEquals(p.next_attempt_at, "2026-12-29T10:30:00.000Z");
  const last = await processMedia(row({ attempts: 5 }), w.deps);
  assertEquals([last.status, last.next_attempt_at], ["failed", null]); // esgotou: fica na lista de pendências
});

Deno.test("arquivo restaurado diferente do original não é aceito", async () => {
  const w = world(await source(), { download: () => Promise.resolve(new Uint8Array(4000)) });
  const p = await processMedia(row(), w.deps);
  assertEquals([p.status, p.last_error], ["failed", "arquivo restaurado do Drive difere do original"]);
  assertEquals(w.saved.a1.drive_file_id, "file1"); // o envio suspeito fica registrado para conferência
});

Deno.test("falha da transcrição: mídia guardada, transcrição marcada como falha (nunca vazia com sucesso) e retomada depois", async () => {
  const w = world(await source(), { transcribe: () => Promise.reject(new Error("gateway 500")) });
  const p = await processMedia(row(), w.deps);
  assertEquals([p.status, p.transcript_status, p.transcript], ["stored", "failed", null]);
  const again = world(null);
  again.drive.set("file1", AUDIO);
  const r = await retryTranscript({ ...row(), drive_file_id: "file1", sha256_original: await sha256Hex(AUDIO), mime_type: "audio/ogg", extension: "ogg", duration_seconds: 12 }, again.deps);
  assertEquals(r.transcript_status, "done");
});

Deno.test("transcrição: sem fala e baixa confiança são marcadas", () => {
  assertEquals(classifyTranscript("  ", 10).transcript_status, "no_speech");
  assertEquals(classifyTranscript("oi", 30).transcript_status, "low_confidence");
  assertEquals(classifyTranscript("bom dia tudo bem com vocês", 6).transcript_status, "done");
});

Deno.test("processamento concorrente: a mesma mídia só é reservada por uma execução", async () => {
  // Espelha a regra da fila no banco: reservar troca a situação, então a segunda execução não encontra nada.
  const queue = [{ ...row(), status: "pending" }];
  const claim = () => { const r = queue.find((q) => q.status === "pending"); if (r) r.status = "processing"; return r; };
  const w = world(await source());
  const [a, b] = [claim(), claim()];
  assert(a && !b);
  await Promise.all([a, b].filter(Boolean).map((r) => processMedia(r as MediaRow, w.deps)));
  assertEquals(w.calls.upload, 1);
});

Deno.test("pasta compartilhada por link ou domínio não é restrita", () => {
  assertEquals(folderIsRestricted([{ type: "user" }, { type: "user" }]), true);
  assertEquals(folderIsRestricted([{ type: "user" }, { type: "anyone" }]), false);
  assertEquals(folderIsRestricted([{ type: "domain" }]), false);
  assertEquals(folderIsRestricted([]), false);
});

const cand = (over: Partial<TimelineCandidate> = {}): TimelineCandidate => ({
  id: "m1", instance_name: "teste", message_id: "MSG1", group_jid: "g1@g.us", group_name: "Grupo de teste", is_group: true, sender_phone: "5516999990000",
  sender_jid: "5516999990000@s.whatsapp.net", sender_name: "Pessoa Teste", lead_id: "L1", canonical_lead_id: "L1", phone_matches: ["L1"], lid_match: null,
  message_text: "Qual o prazo da resina?", media_type: "text", at: "2026-12-28T17:32:05.000Z", product_mentions: ["Resina"], pain_points: ["prazo"], intent: "duvida", ...over,
});

Deno.test("mensagem sem lead confiável não vai para a timeline", () => {
  assertEquals(decideTimeline(cand({ canonical_lead_id: null })), { action: "skip", reason: "lead_inexistente" });
  assertEquals(decideTimeline(cand({ phone_matches: ["L1", "L2"] })), { action: "skip", reason: "telefone_compartilhado" });
  assertEquals(decideTimeline(cand({ phone_matches: ["L9"] })), { action: "skip", reason: "vinculo_nao_confirmado" });
  // remetente da equipe: mesmo com vínculo comprovado, não vira interação do lead
  assertEquals(decideTimeline(cand({ sender_is_team: true })), { action: "skip", reason: "remetente_interno" });
  assertEquals(decideTimeline(cand({ sender_is_team: false })).action, "log");
  assertEquals(decideTimeline(cand({ sender_phone: null, lid_match: null })), { action: "skip", reason: "identidade_nao_comprovada" });
  assertEquals(decideTimeline(cand({ message_text: " ", media_type: "unknown" })), { action: "skip", reason: "sem_conteudo" });
});

Deno.test("lead identificado: evento com data real, grupo, mensagem, análise e chave estável", () => {
  const c = cand({ lead_id: "L0", canonical_lead_id: "L1" }); // cadastro unido: vale o lead canônico
  assertEquals(decideTimeline(c), { action: "log", leadId: "L1" });
  const e = timelineEvent(c, "L1");
  assertEquals([e.lead_id, e.event_type, e.event_timestamp, e.dedupe_hash], ["L1", "sentinela_interacao_monitorada", "2026-12-28T17:32:05.000Z", "sentinela:g1@g.us:MSG1:L1"]);
  assertEquals([e.event_data.grupo, e.event_data.mensagem, e.event_data.produtos, e.event_data.objecoes], ["Grupo de teste", "Qual o prazo da resina?", ["Resina"], ["prazo"]]);
});

Deno.test("duplicata na timeline: a mesma mensagem captada por duas instâncias gera a mesma chave", () => {
  const a = timelineEvent(cand({ id: "m1", instance_name: "inst_a" }), "L1");
  const b = timelineEvent(cand({ id: "m2", instance_name: "inst_b" }), "L1");
  assertEquals(a.dedupe_hash, b.dedupe_hash);
});

Deno.test("áudio de lead identificado leva a transcrição e a referência do Drive", () => {
  const c = cand({ media_type: "audio", message_text: null, media: { status: "stored", drive_file_id: "F1", transcript: "quero comprar", transcript_status: "done", doc_file_id: "D1", sha256: "ab" } });
  const e = timelineEvent(c, "L1");
  assertEquals([e.event_data.transcricao, e.event_data.drive_link, e.event_data.drive_doc_link], ["quero comprar", "https://drive.google.com/file/d/F1/view", "https://docs.google.com/document/d/D1/edit"]);
  const pend = timelineEvent(cand({ media_type: "image", media: { status: "unrecoverable", drive_file_id: null, transcript: null, transcript_status: "not_applicable", doc_file_id: null, sha256: null } }), "L1");
  assertEquals([pend.event_data.drive_link, pend.event_data.midia_situacao], [null, "unrecoverable"]);
});

Deno.test("hash declarado pelo WhatsApp: base64 ou lista de bytes", () => {
  assertEquals(declaredShaHex(hexToB64("ab".repeat(32))), "ab".repeat(32));
  assertEquals(declaredShaHex(Object.fromEntries(Array.from({ length: 32 }, (_, i) => [i, 171]))), "ab".repeat(32));
  assertEquals(declaredShaHex("curto"), null);
});

Deno.test("manifestos mensal e diário viram a mesma lista de conferência", () => {
  const monthly = parseManifest({ month: "2026-11", files: [
    { drive_file_id: "A", sha256: "s1", bytes: 10, message_ids_in_order: ["r1", "r2"] },
    { message_id: "r3", fragments_in_order: [{ drive_file_id: "B", start_character: 0, next_character: 5, sha256: "s2", bytes: 5 }, { drive_file_id: "C", start_character: 5, next_character: 8, sha256: "s3", bytes: 3 }] },
  ] });
  assertEquals(monthly.map((p) => [p.drive_file_id, p.kind, p.fragment_offset, p.is_last]), [["A", "jsonl", null, null], ["B", "fragment", 0, false], ["C", "fragment", 5, true]]);
  const daily = parseManifest({ day_brasilia: "2026-12-24", files: [
    { batch: "diario-1", id: "D", checksum: "s4", bytes: 9, message_ids: ["r4"] },
    { batch: "fragmento-r5-0", id: "E", checksum: "s5", offset: 0, next: 7, last: true, row_id: "r5", bytes: 7 },
    { batch: "resumo-2026-12-24", id: "F", ok: true, rows: 1 },
  ] });
  assertEquals(daily.map((p) => [p.drive_file_id, p.kind, p.row_ids[0]]), [["D", "jsonl", "r4"], ["E", "fragment", "r5"]]);
});

Deno.test("conferência da cópia original: hash e ordem dos IDs", async () => {
  const bytes = new TextEncoder().encode('{"id":"r1","x":1}\n{"id":"r2","x":2}\n');
  const sha = await sha256Hex(bytes);
  assertEquals((await verifyProof({ expected_sha256: sha, kind: "jsonl", row_ids: ["r1", "r2"] }, bytes)).ok, true);
  assertEquals((await verifyProof({ expected_sha256: sha, kind: "jsonl", row_ids: ["r2", "r1"] }, bytes)).error, "ID da linha 1 difere do manifesto");
  assertEquals((await verifyProof({ expected_sha256: "0".repeat(64), kind: "jsonl", row_ids: ["r1", "r2"] }, bytes)).ok, false);
});

Deno.test("ficha: inserção descartada pelo histórico nunca conta como registrada sem o evento desta mensagem", () => {
  assertEquals(timelineOutcome(1, "m1", [], []), { status: "logged", reason: null });
  // reexecução: o evento desta mesma mensagem já existe
  assertEquals(timelineOutcome(0, "m1", [{ entity_id: "m1" }], []), { status: "logged", reason: null });
  // o evento é de outra captura da MESMA mensagem: fica como captura duplicada, não como registrada
  assertEquals(timelineOutcome(0, "m1", [{ entity_id: "m2" }], ["m2"]), { status: "skipped", reason: "captura_duplicada" });
  // descartada e nenhum evento existe: erro, para tentar de novo
  assertEquals(timelineOutcome(0, "m1", [], []).status, "error");
  // a chave está com um evento de outra mensagem, ou repetida: erro, nada é dado como feito
  assertEquals(timelineOutcome(0, "m1", [{ entity_id: "zz" }], []).status, "error");
  assertEquals(timelineOutcome(0, "m1", [{ entity_id: null }], []).status, "error");
  assertEquals(timelineOutcome(0, "m1", [{ entity_id: "m1" }, { entity_id: "m2" }], ["m2"]).status, "error");
});

Deno.test("ficha: prova completa do banco (número inteiro de um único cadastro) vale para áudio sem lead ou com telefone gravado em outra grafia", () => {
  const base = { id: "m1", instance_name: "i", message_id: "X", group_jid: "g@g.us", group_name: "G", is_group: true, sender_phone: "551691112222", sender_jid: "551691112222@s.whatsapp.net", sender_name: "F",
    lead_id: null, canonical_lead_id: null, phone_matches: [], lid_match: null, message_text: null, media_type: "audio", at: "2026-12-10T12:00:00Z" };
  assertEquals(decideTimeline({ ...base, canonical_lead_id: "L1", strong_lead: "L1" }), { action: "log", leadId: "L1" });           // sem lead na mensagem: o banco devolve o comprovado
  assertEquals(decideTimeline({ ...base, lead_id: "L1", canonical_lead_id: "L1", strong_lead: "L1" }), { action: "log", leadId: "L1" });
  assertEquals(decideTimeline({ ...base, lead_id: "L1", canonical_lead_id: "L1", strong_lead: null }), { action: "skip", reason: "vinculo_nao_confirmado" }); // só variação: continua fora
  assertEquals(decideTimeline({ ...base, strong_lead: null }), { action: "skip", reason: "lead_inexistente" });
  assertEquals(decideTimeline({ ...base, lead_id: "L2", canonical_lead_id: "L2", strong_lead: "L1" }), { action: "skip", reason: "vinculo_nao_confirmado" }); // nunca troca o lead da mensagem
  assertEquals(decideTimeline({ ...base, canonical_lead_id: "L1", strong_lead: "L1", sender_is_team: true }), { action: "skip", reason: "remetente_interno" });
});
