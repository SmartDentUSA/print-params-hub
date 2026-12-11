// Grava a ficha (metadata.json) de cada reunião no Google Drive da conta das transcrições, numa pasta interna própria.
// A pasta fica na raiz do Drive (só o dono acessa) e NÃO dentro da pasta "Meet Recordings", porque aquela pasta está
// compartilhada por link e tudo o que entra nela herda esse acesso. Usa as mesmas conexões do Drive já usadas para ler as
// transcrições; os documentos originais não são tocados.
// deno-lint-ignore-file no-explicit-any
import { MEET_NOTES_FOLDER_ID, METADATA_FOLDER_NAME, metadataFileName } from "./meeting-metadata.ts";

const GW = "https://connector-gateway.lovable.dev/google_drive";
const FOLDER_MIME = "application/vnd.google-apps.folder";
const keys = () => [Deno.env.get("GOOGLE_DRIVE_API_KEY_1"), Deno.env.get("GOOGLE_DRIVE_API_KEY")].filter((k): k is string => !!k);
const headers = (key: string) => ({ Authorization: `Bearer ${Deno.env.get("LOVABLE_API_KEY") ?? ""}`, "X-Connection-Api-Key": key });

async function call(key: string, path: string, init: RequestInit = {}): Promise<any> {
  const r = await fetch(`${GW}${path}`, { ...init, headers: { ...headers(key), ...(init.headers ?? {}) }, signal: AbortSignal.timeout(12_000) });
  const text = await r.text();
  if (!r.ok) throw new Error(`drive_${r.status}: ${text.slice(0, 200)}`);
  return text ? JSON.parse(text) : {};
}
const PARENT = "root";
async function ensureFolder(key: string): Promise<string> {
  const q = encodeURIComponent(`'${PARENT}' in parents and name='${METADATA_FOLDER_NAME}' and mimeType='${FOLDER_MIME}' and trashed=false`);
  const found = await call(key, `/drive/v3/files?q=${q}&fields=files(id,createdTime)&orderBy=createdTime&pageSize=5&supportsAllDrives=true&includeItemsFromAllDrives=true`);
  if (found.files?.[0]?.id) return String(found.files[0].id);
  const made = await call(key, `/drive/v3/files?fields=id&supportsAllDrives=true`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: METADATA_FOLDER_NAME, mimeType: FOLDER_MIME, parents: [PARENT] }) });
  return String(made.id);
}
function multipart(meta: Record<string, unknown>, content: string) {
  const boundary = `bdry_${crypto.randomUUID()}`;
  const body = `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${content}\r\n--${boundary}--`;
  return { body: new TextEncoder().encode(body), type: `multipart/related; boundary=${boundary}` };
}

/**
 * Cria ou atualiza o arquivo da ficha (um por reunião, pelo identificador). Tenta cada conexão do Drive; lança erro se
 * nenhuma conseguir — quem chama registra a falha na ficha e tenta de novo depois, sem perder o agendamento.
 */
export async function saveMetadataFile(metadata: { identificacao: { meeting_id: string } }, existingFileId?: string | null): Promise<{ fileId: string; folderId: string | null }> {
  if (!Deno.env.get("LOVABLE_API_KEY") || !keys().length) throw new Error("drive_nao_configurado");
  const name = metadataFileName(metadata.identificacao.meeting_id), content = JSON.stringify(metadata, null, 2);
  let last: unknown = null;
  for (const key of keys()) {
    try {
      let id = existingFileId ?? null, folderId: string | null = null;
      if (!id) {
        folderId = await ensureFolder(key);
        const q = encodeURIComponent(`'${folderId}' in parents and name='${name}' and trashed=false`);
        id = (await call(key, `/drive/v3/files?q=${q}&fields=files(id)&pageSize=1&supportsAllDrives=true&includeItemsFromAllDrives=true`)).files?.[0]?.id ?? null;
      }
      const m = multipart(id ? { name } : { name, parents: [folderId], mimeType: "application/json" }, content);
      const saved = await call(key, id ? `/upload/drive/v3/files/${id}?uploadType=multipart&fields=id&supportsAllDrives=true` : `/upload/drive/v3/files?uploadType=multipart&fields=id&supportsAllDrives=true`, { method: id ? "PATCH" : "POST", headers: { "Content-Type": m.type }, body: m.body });
      return { fileId: String(saved.id), folderId };
    } catch (e) { last = e; }
  }
  throw last instanceof Error ? last : new Error("drive_falhou");
}

/** Conferência (somente leitura, cria a subpasta se faltar): quem tem acesso à pasta das fichas e quantas existem. */
export async function metadataFolderInfo(): Promise<{ folder_id: string; files: number; access: Array<{ type: string; role: string }>; public_link: boolean }> {
  let last: unknown = null;
  for (const key of keys()) {
    try {
      const folderId = await ensureFolder(key);
      // Pasta vazia criada por engano dentro da pasta compartilhada das transcrições: vai para a lixeira (só se estiver vazia).
      try {
        const old = await call(key, `/drive/v3/files?q=${encodeURIComponent(`'${MEET_NOTES_FOLDER_ID}' in parents and name='${METADATA_FOLDER_NAME}' and mimeType='${FOLDER_MIME}' and trashed=false`)}&fields=files(id)&pageSize=5`);
        for (const f of old.files ?? []) {
          const inside = await call(key, `/drive/v3/files?q=${encodeURIComponent(`'${f.id}' in parents and trashed=false`)}&fields=files(id)&pageSize=1`);
          if (!(inside.files ?? []).length) await call(key, `/drive/v3/files/${f.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ trashed: true }) });
        }
      } catch (_) { /* limpeza opcional */ }
      const [perm, files] = await Promise.all([
        call(key, `/drive/v3/files/${folderId}/permissions?fields=permissions(type,role)&supportsAllDrives=true`),
        call(key, `/drive/v3/files?q=${encodeURIComponent(`'${folderId}' in parents and trashed=false`)}&fields=files(id)&pageSize=1000&supportsAllDrives=true&includeItemsFromAllDrives=true`),
      ]);
      const access = (perm.permissions ?? []).map((p: any) => ({ type: String(p.type), role: String(p.role) }));
      return { folder_id: folderId, files: (files.files ?? []).length, access, public_link: access.some((a: any) => a.type === "anyone") };
    } catch (e) { last = e; }
  }
  throw last instanceof Error ? last : new Error("drive_falhou");
}
