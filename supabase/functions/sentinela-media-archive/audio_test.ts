// Testes sintéticos: nenhum dado real, nenhuma chamada a banco, Drive ou serviço de transcrição.
import { assert, assertEquals } from "jsr:@std/assert@1";
import { type AudioDeps, type AudioJob, type DocMeta, type DocRow, docWriteBlock, phoneDocHtml, phoneDocName, phoneForms, type RecoverDeps, recoverFromProvider, type RecoverRow, TRANSCRIBE_POOL, transcribeFromBackup } from "./audio.ts";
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

Deno.test("tempo da rodada esgotado: nada é pedido ao serviço e tudo volta para a fila", async () => {
  const f = await fixture();
  const t = Date.parse("2026-12-30T20:00:00Z");
  const w = world(f.file, { now: () => new Date(t) });
  const r = await transcribeFromBackup(f.job, w.deps, t - 1);
  assertEquals([r.stop, r.counts, w.calls.released, w.calls.transcribe], ["tempo da rodada", {}, ["q-row-a1", "q-row-a2"], 0]);
});

/** Arquivo sintético com vários áudios; `same` repete os bytes do primeiro em outra mensagem. */
async function many(n: number, same: number[] = []) {
  const audios = Array.from({ length: n }, (_, i) => ogg(same.includes(i) ? 3 : 3 + i * 2));
  const rows = audios.map((_, i) => `row-${i}`);
  const file = enc.encode((await Promise.all(audios.map((a, i) => line(rows[i], `M${i}`, a)))).join("\n") + "\n");
  const job: AudioJob = {
    file: { drive_file_id: "arqN", expected_sha256: await sha256Hex(file), bytes: file.length, row_ids: rows },
    targets: await Promise.all(rows.map(async (r, i) => ({ id: `q-${r}`, message_row_id: r, message_id: `M${i}`, expected_sha256: await sha256Hex(audios[i]), seconds: 12, mimetype: "audio/ogg", attempts: 1 }))),
  };
  return { job, file: () => file.slice() };
}

Deno.test("lote por arquivo: uma leitura, no máximo 3 pedidos simultâneos, cada áudio gravado uma vez", async () => {
  const f = await many(8);
  let running = 0, peak = 0;
  const w = world(f.file, { transcribe: async () => { running++; peak = Math.max(peak, running); await new Promise((r) => setTimeout(r, 5)); running--; return { text: TEXT }; } });
  const r = await transcribeFromBackup(f.job, w.deps, FAR);
  assertEquals([r.counts, r.stop, w.calls.download, Object.keys(w.saved).length], [{ transcricao_done: 8 }, null, 1, 8]);
  assert(peak <= TRANSCRIBE_POOL && peak > 1, `simultâneos: ${peak}`);
});

Deno.test("áudio repetido no mesmo arquivo: um único pedido ao serviço e a mesma transcrição nas duas mensagens", async () => {
  const f = await many(3, [0, 2]);
  const done = new Map<string, Transcript>();
  let asked = 0;
  const w = world(f.file, {
    transcribe: () => { asked++; return Promise.resolve({ text: TEXT }); },
    findTranscriptByHash: (sha) => Promise.resolve(done.get(sha) ?? null),
  });
  const save = w.deps.save;
  w.deps.save = (id, patch) => { if (patch.transcript_status === "done") done.set(String(patch.sha256_original), { id, transcript: String(patch.transcript), transcript_status: "done", transcript_language: "pt" }); return save(id, patch); };
  const r = await transcribeFromBackup(f.job, w.deps, FAR);
  assertEquals([r.counts, asked], [{ transcricao_done: 3 }, 2]);
  assertEquals([w.saved["q-row-2"].transcript, w.saved["q-row-2"].transcript_reused_from], [TEXT, "q-row-0"]);
});

Deno.test("serviço ocupado no meio do lote: o que já saiu fica gravado e o resto volta, sem transcrição inventada", async () => {
  const f = await many(7);
  let n = 0;
  const w = world(f.file, { transcribe: () => ++n > 3 ? Promise.reject(new Error("503 Service Unavailable")) : Promise.resolve({ text: TEXT }) });
  const r = await transcribeFromBackup(f.job, w.deps, FAR);
  assertEquals([r.stop, r.counts], ["serviço de transcrição ocupado", { transcricao_done: 3 }]);
  assertEquals(w.calls.released.sort(), ["q-row-3", "q-row-4", "q-row-5", "q-row-6"]);
  assert(Object.values(w.saved).every((p) => p.transcript_status === "done" || !("transcript_status" in p)));
});

Deno.test("erro interno do serviço: tentativa contada, rodada interrompida e o restante devolvido", async () => {
  const f = await many(7);
  let n = 0;
  const w = world(f.file, { transcribe: () => ++n > 3 ? Promise.reject(new Error("AI Gateway request failed (HTTP 500).")) : Promise.resolve({ text: TEXT }) });
  const r = await transcribeFromBackup(f.job, w.deps, FAR);
  assertEquals([r.stop, r.counts, n], ["serviço de transcrição com erro interno", { transcricao_done: 3, transcricao_failed: 3 }, 6]);
  assertEquals(w.calls.released, ["q-row-6"]); // só o que nem chegou a ser pedido
  assertEquals([w.saved["q-row-3"].transcript_status, w.saved["q-row-3"].transcript], ["failed", null]);
});

const DOC_OK: DocMeta = { mimeType: "application/vnd.google-apps.document", parents: ["pasta"], trashed: false, ownedByMe: true, owners: 1 };
const OWNER = [{ type: "user", role: "owner" }];
Deno.test("Doc existente: só recebe texto se continuar do dono, na pasta privada e sem outro acesso", () => {
  assertEquals(docWriteBlock(DOC_OK, OWNER, "pasta"), null);
  assertEquals(docWriteBlock(null, null, "pasta"), "documento inacessível");
  assertEquals(docWriteBlock(DOC_OK, null, "pasta"), "documento inacessível");
  assertEquals(docWriteBlock(DOC_OK, [...OWNER, { type: "anyone", role: "reader" }], "pasta"), "documento com acesso além do dono"); // link aberto depois
  assertEquals(docWriteBlock(DOC_OK, [...OWNER, { type: "user", role: "writer" }], "pasta"), "documento com acesso além do dono"); // compartilhado com alguém
  assertEquals(docWriteBlock(DOC_OK, [...OWNER, { type: "domain", role: "reader" }], "pasta"), "documento com acesso além do dono");
  assertEquals(docWriteBlock(DOC_OK, [], "pasta"), "documento com acesso além do dono"); // sem lista de acessos não há prova
  assertEquals(docWriteBlock({ ...DOC_OK, parents: ["outra"] }, OWNER, "pasta"), "documento fora da pasta privada"); // movido
  assertEquals(docWriteBlock({ ...DOC_OK, parents: ["pasta", "outra"] }, OWNER, "pasta"), "documento fora da pasta privada");
  assertEquals(docWriteBlock({ ...DOC_OK, ownedByMe: false }, OWNER, "pasta"), "dono do documento diverge"); // transferido
  assertEquals(docWriteBlock({ ...DOC_OK, owners: 2 }, OWNER, "pasta"), "dono do documento diverge");
  assertEquals(docWriteBlock({ ...DOC_OK, trashed: true }, OWNER, "pasta"), "documento na lixeira");
  assertEquals(docWriteBlock({ ...DOC_OK, mimeType: "application/pdf" }, OWNER, "pasta"), "arquivo não é um Google Docs");
});

const RROW: RecoverRow = { id: "q1", message_row_id: "m1", instance_name: "inst", group_jid: "g@g.us", group_name: "Grupo", message_id: "MSGID0001", media_type: "audio", message_at: "2026-10-29T13:18:57Z", recovery_attempts: 0 };
async function recoverWorld(bytes: Uint8Array, over: Partial<RecoverDeps> = {}) {
  const saved: Record<string, unknown> = {};
  const calls = { provider: 0, upload: 0, transcribe: 0 };
  const stored = new Map<string, Uint8Array>();
  const d: RecoverDeps = {
    now: () => new Date("2026-12-30T21:00:00Z"),
    source: async () => ({ base64: null, b64_chars: null, declared_sha256: hexToB64(await sha256Hex(bytes)), mimetype: "audio/ogg; codecs=opus", seconds: 12, caption: null, file_name: null, key: { id: "MSGID0001" } }),
    provider: () => { calls.provider++; return Promise.resolve({ bytes, mime: "audio/ogg", note: "ok" }); },
    upload: (_r, _n, b) => { calls.upload++; stored.set("novo", b); return Promise.resolve({ fileId: "novo", folderId: "priv" }); },
    download: (id) => Promise.resolve(stored.get(id)!),
    findTranscriptByHash: () => Promise.resolve(null),
    transcribe: () => { calls.transcribe++; return Promise.resolve({ text: TEXT }); },
    save: (_id, p) => { Object.assign(saved, p); return Promise.resolve(); },
    ...over,
  };
  return { d, saved, calls };
}

Deno.test("áudio sem bytes: provedor sem a mídia ou com bytes diferentes → nada guardado, causa registrada, registro intacto", async () => {
  const good = ogg(9);
  const none = await recoverWorld(good, { provider: () => Promise.resolve({ bytes: null, mime: "", note: "resposta 400" }) });
  const r1 = await recoverFromProvider(RROW, none.d);
  assertEquals([r1.recovered, none.calls.upload, none.calls.transcribe, none.saved.recovery_attempts], [false, 0, 0, 1]);
  assert(String(none.saved.recovery_note).includes("resposta 400") && !("status" in none.saved) && !("transcript" in none.saved));
  const other = await recoverWorld(good, { provider: () => Promise.resolve({ bytes: ogg(10), mime: "audio/ogg", note: "ok" }) });
  const r2 = await recoverFromProvider(RROW, other.d);
  assertEquals([r2.recovered, other.calls.upload, other.calls.transcribe], [false, 0, 0]);
  assert(r2.cause.includes("hash diferente") && !("status" in other.saved));
  const nohash = await recoverWorld(good, { source: () => Promise.resolve({ base64: null, b64_chars: null, declared_sha256: null, mimetype: null, seconds: null, caption: null, file_name: null, key: { id: "x" } }) });
  const r3 = await recoverFromProvider(RROW, nohash.d);
  assertEquals([r3.recovered, nohash.calls.provider], [false, 0]);
  const down = await recoverWorld(good, { provider: () => Promise.reject(new Error("timeout")) });
  assertEquals((await recoverFromProvider(RROW, down.d)).recovered, false);
});

Deno.test("áudio sem bytes: bytes com hash idêntico ao declarado são guardados, relidos e transcritos", async () => {
  const good = ogg(9);
  const w = await recoverWorld(good);
  const r = await recoverFromProvider(RROW, w.d);
  assertEquals([r.recovered, w.calls.upload, w.calls.transcribe], [true, 1, 1]);
  assertEquals([w.saved.status, w.saved.sha256_original, w.saved.sha256_restored, w.saved.transcript_status, w.saved.transcript, w.saved.drive_file_id],
    ["stored", await sha256Hex(good), await sha256Hex(good), "done", TEXT, "novo"]);
  // cópia guardada que volta diferente não conta
  const bad = await recoverWorld(good, { download: () => Promise.resolve(ogg(4)) });
  const rb = await recoverFromProvider(RROW, bad.d);
  assert(!rb.recovered && !("status" in bad.saved) && bad.calls.transcribe === 0);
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

// ---------- Doc novo: vazio e neutro antes de qualquer dado ----------
import { INDEX_DOC_NAME, indexDocHtml, indexSignature, NEUTRAL_DOC_NAME, type NewDocDeps, writeNewDoc } from "./audio.ts";
function docWorld(over: Partial<NewDocDeps> = {}) {
  const log: string[] = [];
  let pending: string | null = null;
  const d: NewDocDeps = {
    createEmpty: (name) => { log.push(`create:${name}`); return Promise.resolve("novo"); },
    block: (id) => { log.push(`block:${id}`); return Promise.resolve(null); },
    folderPrivate: () => { log.push("folder"); return Promise.resolve(true); },
    write: (id, name) => { log.push(`write:${id}:${name}`); return Promise.resolve(); },
    remember: (id) => { pending = id; log.push(`remember:${id}`); return Promise.resolve(); },
    ...over,
  };
  return { d, log, pending: () => pending };
}
const NAME = "Sentinela | Áudios transcritos | +5516999990001 | 5516999990001";
Deno.test("Doc novo: nasce vazio e com nome neutro; nome e texto só depois de conferir pasta, dono e acessos, e é conferido de novo", async () => {
  const w = docWorld();
  const r = await writeNewDoc(NAME, "<html>texto</html>", null, w.d);
  assertEquals(r, { docId: "novo", block: null, created: true, written: true });
  assertEquals(w.log, [`create:${NEUTRAL_DOC_NAME}`, "remember:novo", "folder", "block:novo", `write:novo:${NAME}`, "remember:null", "block:novo"]);
  assert(!NEUTRAL_DOC_NAME.match(/\d/), "nome neutro sem número");
});
Deno.test("Doc novo com acesso além do dono: nenhum nome ou texto é gravado e o vazio fica guardado para a próxima rodada", async () => {
  const w = docWorld({ block: () => Promise.resolve("documento com acesso além do dono") });
  const r = await writeNewDoc(NAME, "<html>texto</html>", null, w.d);
  assertEquals([r.block, r.written, w.pending()], ["documento com acesso além do dono", false, "novo"]);
  assert(!w.log.some((l) => l.startsWith("write")));
});
Deno.test("Doc novo: subpasta que deixou de ser privada impede a gravação", async () => {
  const w = docWorld({ folderPrivate: () => Promise.resolve(false) });
  const r = await writeNewDoc(NAME, "x", null, w.d);
  assertEquals([r.block, r.written], ["subpasta sem garantia de privacidade", false]);
  assert(!w.log.some((l) => l.startsWith("write")));
});
Deno.test("Doc novo: o vazio de uma rodada interrompida é reaproveitado (sem criar outro); se sumiu, é esquecido sem gravar", async () => {
  const w = docWorld();
  const r = await writeNewDoc(NAME, "x", "antigo", w.d);
  assertEquals([r.docId, r.created, r.written], ["antigo", false, true]);
  assert(!w.log.some((l) => l.startsWith("create")));
  let pend: string | null = "antigo";
  const g = docWorld({ block: () => Promise.resolve("documento na lixeira"), remember: (id) => { pend = id; return Promise.resolve(); } });
  const q = await writeNewDoc(NAME, "x", "antigo", g.d);
  assertEquals([q.written, q.block, pend], [false, "documento na lixeira", null]);
});
Deno.test("Doc novo: acesso que aparece depois da gravação é sinalizado", async () => {
  let n = 0;
  const w = docWorld({ block: () => Promise.resolve(n++ ? "documento com acesso além do dono" : null) });
  const r = await writeNewDoc(NAME, "x", null, w.d);
  assertEquals([r.written, r.block], [true, "documento com acesso além do dono"]);
});
Deno.test("Índice: mês → telefone → documento, com o número nas duas formas; assinatura muda só quando o conteúdo muda", () => {
  const rows = [
    { month: "2026-12", key: "+5516999990001", doc: "d1", n: 2, first_at: "2026-12-10T12:00:00Z", last_at: "2026-12-11T12:00:00Z", synced_at: "2026-12-30T21:00:00Z" },
    { month: "2026-11", key: "+5516999990001", doc: "d1", n: 1, first_at: "2026-11-10T12:00:00Z", last_at: "2026-11-10T12:00:00Z", synced_at: "2026-12-30T20:00:00Z" },
    { month: "2026-12", key: "sem-telefone:2026-12", doc: "d2", n: 3, first_at: "2026-12-10T12:00:00Z", last_at: "2026-12-10T12:00:00Z", synced_at: null },
  ];
  const html = indexDocHtml(rows);
  assert(html.indexOf("2026-12") < html.indexOf("2026-11"));
  assert(html.includes("+5516999990001") && html.includes("5516999990001") && html.includes("document/d/d1/edit") && html.includes("sem telefone confirmado"));
  assertEquals(indexSignature(rows), indexSignature([...rows].reverse()));
  assert(indexSignature(rows) !== indexSignature([{ ...rows[0], n: 3 }, rows[1], rows[2]]));
  assert(!INDEX_DOC_NAME.match(/\d/));
});
