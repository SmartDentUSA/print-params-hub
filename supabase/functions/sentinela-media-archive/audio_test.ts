// Testes sintéticos: nenhum dado real, nenhuma chamada a banco, Drive ou serviço de transcrição.
import { assert, assertEquals } from "jsr:@std/assert@1";
import { type AudioDeps, type AudioJob, type DocRow, phoneDocHtml, phoneDocName, phoneForms, transcribeFromBackup } from "./audio.ts";
import { retryTranscript, sha256Hex, type Transcript } from "./logic.ts";

const enc = new TextEncoder();
const b64 = (b: Uint8Array) => btoa(String.fromCharCode(...b));
const hexToB64 = (hex: string) => b64(new Uint8Array(hex.match(/../g)!.map((h) => parseInt(h, 16))));
const ogg = (seed: number, n = 3000) => { const b = new Uint8Array(n).map((_, i) => (i * seed) % 251); b.set(enc.encode("OggS")); return b; };
const TEXT = "bom dia, quero saber o prazo de entrega da resina por favor";

async function line(id: string, msg: string, bytes: Uint8Array, kind = "audio") {
  return JSON.stringify({ id, message_id: msg, raw_payload: { key: { id: msg }, message: { [`${kind}Message`]: { fileSha256: hexToB64(await sha256Hex(bytes)), fileLength: bytes.length, seconds: 12 }, base64: b64(bytes) } } });
}
/** Arquivo de cópia sintético com uma imagem e dois áudios, mais o trabalho que o banco entregaria. */
async function fixture(over: { expected?: Record<string, string>; fileSha?: string; targets?: string[] } = {}) {
  const a1 = ogg(7), a2 = ogg(11), img = new Uint8Array(500).fill(9);
  const text = [await line("row-img", "IMG", img, "image"), await line("row-a1", "MSG1", a1), await line("row-a2", "MSG2", a2)].join("\n") + "\n";
  const file = enc.encode(text);
  const shas: Record<string, string> = { "row-a1": await sha256Hex(a1), "row-a2": await sha256Hex(a2) };
  const job: AudioJob = {
    file: { drive_file_id: "arq1", expected_sha256: over.fileSha ?? await sha256Hex(file), bytes: file.length, row_ids: ["row-img", "row-a1", "row-a2"] },
    targets: (over.targets ?? ["row-a1", "row-a2"]).map((r, i) => ({ id: `q-${r}`, message_row_id: r, message_id: r === "row-a1" ? "MSG1" : "MSG2", expected_sha256: over.expected?.[r] ?? shas[r] ?? null, seconds: 12, mimetype: "audio/ogg; codecs=opus", attempts: i + 1 })),
  };
  return { job, file: () => file.slice(), a1, a2, shas };
}
function world(file: () => Uint8Array, over: Partial<AudioDeps> = {}) {
  const saved: Record<string, Record<string, unknown>> = {};
  const calls = { download: 0, transcribe: 0, released: [] as string[], pause: null as string | null, sent: [] as Uint8Array[] };
  const deps: AudioDeps = {
    now: () => new Date("2026-12-30T20:00:00Z"),
    download: () => { calls.download++; return Promise.resolve(file()); },
    findTranscriptByHash: () => Promise.resolve(null),
    transcribe: (bytes) => { calls.transcribe++; calls.sent.push(bytes); return Promise.resolve({ text: TEXT }); },
    save: (id, patch) => { saved[id] = { ...(saved[id] ?? {}), ...patch }; return Promise.resolve(); },
    release: (ids, pause) => { calls.released.push(...ids); if (pause) calls.pause = pause; return Promise.resolve(); },
    ...over,
  };
  return { deps, saved, calls };
}
const FAR = Date.parse("2026-12-31T00:00:00Z");

Deno.test("áudio antigo: bytes exatos da cópia, conferidos pelo hash provado, e transcrição real", async () => {
  const f = await fixture();
  const w = world(f.file);
  const r = await transcribeFromBackup(f.job, w.deps, FAR);
  assertEquals(r, { counts: { transcricao_done: 2 }, stop: null });
  assertEquals(w.calls.download, 1); // um arquivo lido uma vez para os dois áudios
  const p = w.saved["q-row-a1"];
  assertEquals([p.status, p.bytes_source, p.backup_file_id, p.transcript_status, p.transcript], ["backup_verified", "copia_historica_drive", "arq1", "done", TEXT]);
  assertEquals([p.sha256_original, p.sha256_restored, p.size_bytes, p.extension, p.duration_seconds], [f.shas["row-a1"], f.shas["row-a1"], 3000, "ogg", 12]);
  assertEquals([p.phone_doc_dirty, p.timeline_dirty, p.transcript_next_at], [true, true, null]);
  // o serviço recebe exatamente os bytes do áudio, não o arquivo de cópia inteiro
  assertEquals(w.calls.sent[0], f.a1);
  assertEquals(w.calls.sent[0].buffer.byteLength, 3000);
  assert(!("drive_file_id" in p), "mídia antiga não é reenviada a pasta nenhuma");
});

Deno.test("reexecução e áudio idêntico: reaproveita a transcrição do mesmo hash, sem transcrever de novo", async () => {
  const f = await fixture();
  const prior: Transcript = { id: "antigo", transcript: "texto já existente", transcript_status: "done", transcript_language: "pt" };
  const w = world(f.file, { findTranscriptByHash: () => Promise.resolve(prior) });
  await transcribeFromBackup(f.job, w.deps, FAR);
  assertEquals(w.calls.transcribe, 0);
  assertEquals([w.saved["q-row-a1"].transcript, w.saved["q-row-a1"].transcript_reused_from], ["texto já existente", "antigo"]);
});

Deno.test("hash divergente do provado: preserva, sinaliza e não transcreve", async () => {
  const f = await fixture({ expected: { "row-a1": "0".repeat(64) } });
  const w = world(f.file);
  const r = await transcribeFromBackup(f.job, w.deps, FAR);
  assertEquals(r.counts, { copia_indisponivel: 1, transcricao_done: 1 });
  const p = w.saved["q-row-a1"];
  assertEquals([p.status, p.transcript_status, p.transcript], ["backup_unavailable", "failed", null]);
  assertEquals(w.calls.transcribe, 1);
});

Deno.test("arquivo de cópia alterado, mensagem ausente e prova ausente: nada é transcrito", async () => {
  const bad = await fixture({ fileSha: "f".repeat(64) });
  const w = world(bad.file);
  assertEquals((await transcribeFromBackup(bad.job, w.deps, FAR)).counts, { copia_indisponivel: 2 });
  assertEquals(w.calls.transcribe, 0);
  assertEquals(w.saved["q-row-a2"].transcript_error, "arquivo relido difere do manifesto");

  const missing = await fixture({ targets: ["row-x"] });
  const w2 = world(missing.file);
  await transcribeFromBackup(missing.job, w2.deps, FAR);
  assertEquals([w2.saved["q-row-x"].status, w2.saved["q-row-x"].transcript_error, w2.calls.transcribe], ["backup_unavailable", "mensagem ausente no arquivo", 0]);

  const noProof = await fixture();
  noProof.job.targets[0].expected_sha256 = null;
  const w3 = world(noProof.file);
  await transcribeFromBackup(noProof.job, w3.deps, FAR);
  assertEquals([w3.saved["q-row-a1"].status, w3.saved["q-row-a1"].transcript], ["backup_unavailable", null]);
});

Deno.test("áudio sem fala não vira texto; baixa confiança fica marcada", async () => {
  const f = await fixture();
  let n = 0;
  const w = world(f.file, { transcribe: () => Promise.resolve({ text: n++ ? "sim" : "   " }) });
  const r = await transcribeFromBackup(f.job, w.deps, FAR);
  assertEquals(r.counts, { transcricao_no_speech: 1, transcricao_low_confidence: 1 });
  assertEquals([w.saved["q-row-a1"].transcript_status, w.saved["q-row-a1"].transcript], ["no_speech", null]);
});

Deno.test("falha → sucesso: a falha não vira transcrição vazia e a nova tentativa conclui na mesma linha", async () => {
  const f = await fixture({ targets: ["row-a1"] });
  let fail = true;
  const w = world(f.file, { transcribe: () => fail ? Promise.reject(new Error("erro interno do modelo")) : Promise.resolve({ text: TEXT }) });
  const r1 = await transcribeFromBackup(f.job, w.deps, FAR);
  assertEquals(r1, { counts: { transcricao_failed: 1 }, stop: null });
  let p = w.saved["q-row-a1"];
  assertEquals([p.status, p.transcript_status, p.transcript, p.timeline_dirty], ["backup_verified", "failed", null, true]);
  assert(!("transcript_next_at" in p), "a espera definida na entrega continua valendo");
  fail = false;
  await transcribeFromBackup(f.job, w.deps, FAR);
  p = w.saved["q-row-a1"];
  assertEquals([p.transcript_status, p.transcript, p.timeline_dirty, p.phone_doc_dirty], ["done", TEXT, true, true]);
  assertEquals(Object.keys(w.saved), ["q-row-a1"]); // mesma linha, nada duplicado
});

Deno.test("limite do Drive: devolve as tentativas e não grava nada", async () => {
  const f = await fixture();
  const w = world(f.file, { download: () => Promise.reject(new Error("Drive download 429: Quota exceeded")) });
  assertEquals(await transcribeFromBackup(f.job, w.deps, FAR), { counts: {}, stop: "limite do Drive" });
  assertEquals([w.calls.released, Object.keys(w.saved)], [["q-row-a1", "q-row-a2"], []]);
});

Deno.test("serviço ocupado devolve as tentativas; recusa por saldo pausa a rotina; nunca grava transcrição", async () => {
  const f = await fixture();
  const busy = world(f.file, { transcribe: () => Promise.reject(new Error("429 Too Many Requests")) });
  assertEquals((await transcribeFromBackup(f.job, busy.deps, FAR)).stop, "serviço de transcrição ocupado");
  assertEquals([busy.calls.released, busy.calls.pause], [["q-row-a1", "q-row-a2"], null]);
  assertEquals([busy.saved["q-row-a1"].status, "transcript_status" in busy.saved["q-row-a1"]], ["backup_verified", false]);
  const paid = world(f.file, { transcribe: () => Promise.reject(new Error("402 Payment Required")) });
  const r = await transcribeFromBackup(f.job, paid.deps, FAR);
  assert(paid.calls.pause && r.stop === paid.calls.pause);
});

Deno.test("tempo da rodada esgotado: o que não foi lido volta para a fila", async () => {
  const f = await fixture();
  let t = Date.parse("2026-12-30T20:00:00Z");
  const w = world(f.file, { now: () => new Date(t), transcribe: () => { t += 60_000; return Promise.resolve({ text: TEXT }); } });
  const r = await transcribeFromBackup(f.job, w.deps, t + 30_000);
  assertEquals([r.stop, r.counts, w.calls.released], ["tempo da rodada", { transcricao_done: 1 }, ["q-row-a2"]]);
});

Deno.test("transcrição tardia de mídia nova marca o Doc e a ficha para atualização", async () => {
  const bytes = ogg(5);
  const saved: Record<string, unknown> = {};
  await retryTranscript({ id: "n1", message_row_id: "m", stable_key: "k", instance_name: "i", group_jid: null, group_name: null, message_id: "X", media_type: "audio", message_at: "2026-12-30T10:00:00Z", attempts: 1, drive_file_id: "d1", sha256_original: await sha256Hex(bytes) }, {
    now: () => new Date(), source: () => Promise.resolve(null), evolution: () => Promise.resolve(null), findStoredByHash: () => Promise.resolve(null),
    upload: () => Promise.reject(new Error("não usado")), download: () => Promise.resolve(bytes), findTranscriptByHash: () => Promise.resolve(null),
    transcribe: () => Promise.resolve({ text: TEXT }), save: (_id, p) => { Object.assign(saved, p); return Promise.resolve(); },
  });
  assertEquals([saved.transcript_status, saved.timeline_dirty, saved.phone_doc_dirty, saved.doc_dirty], ["done", true, true, true]);
});

Deno.test("telefone: só as formas do mesmo número; nada inferido", () => {
  assertEquals(phoneForms("+5516997501531"), { e164: "+5516997501531", plain: "5516997501531", national: "16997501531" });
  assertEquals(phoneForms("+14155550123"), { e164: "+14155550123", plain: "14155550123", national: null });
  for (const bad of [null, "", "sem-telefone:2026-12", "120363000000000001999", "0123456789", "12345"]) assertEquals(phoneForms(bad), null);
});

const docRow = (over: Partial<DocRow> = {}): DocRow => ({
  id: "a1", stable_key: "120363@g.us|MSG1|audio|0", message_id: "MSG1", message_at: "2026-12-10T15:04:05Z", group_name: "Grupo <teste>", group_jid: "120363@g.us", instance_name: "inst",
  sender_name: "Fulano & Cia", sender_e164: "+5516999990001", sender_is_team: false, status: "backup_verified", transcript: "olá <b>tudo</b> bem", transcript_status: "done",
  duration_seconds: 12, size_bytes: 3000, sha256: "ab".repeat(32), backup_file_id: "arq1", drive_file_id: null, phone_doc_file_id: null, lead_e164: null, ...over,
});

Deno.test("Doc por telefone: número com e sem +, texto integral, referência do original e sem HTML injetado", () => {
  assertEquals(phoneDocName("+5516999990001"), "Sentinela | Áudios transcritos | +5516999990001 | 5516999990001");
  const html = phoneDocHtml("+5516999990001", [docRow(), docRow({ id: "a2", lead_e164: "+5516988887777", transcript_status: "low_confidence" }), docRow({ id: "a3", lead_e164: "+5516999990001", transcript: null, transcript_status: "no_speech" })]);
  for (const s of ["+5516999990001", " 5516999990001", "16999990001", "olá &lt;b&gt;tudo&lt;/b&gt; bem", "Fulano &amp; Cia", "2026-12-10 12:04:05", "arq1", "ab".repeat(32), "120363@g.us|MSG1|audio|0", "transcrição completa", "baixa confiança", "sem fala identificada"]) assert(html.includes(s), s);
  assert(html.includes("telefone do cadastro +5516988887777 · 5516988887777 · 16988887777"), "lead com telefone diferente aparece separado do remetente");
  assert(html.includes("mesmo telefone do remetente"));
  assert(!html.includes("<b>tudo</b>"));
});

Deno.test("Doc sem telefone: marcado como não confirmado, sem número algum", () => {
  assertEquals(phoneDocName("sem-telefone:2026-12"), "Sentinela | Áudios transcritos | sem telefone confirmado | 2026-12");
  const html = phoneDocHtml("sem-telefone:2026-12", [docRow({ sender_e164: null, sender_name: null })]);
  assert(html.includes("não confirmado") && !/\+?55\d{10,11}/.test(html.replace(/120363@g\.us\S*/g, "")));
  assert(phoneDocHtml("sem-telefone:2026-12", []).includes("Nenhum áudio neste documento"));
});
