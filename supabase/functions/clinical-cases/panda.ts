import { pandaApiKey, uploadTestimonialVideo, getPandaVideo } from "../_shared/pandavideo-testimonials.ts";

import { professionalVideoFolder } from "./video-rules.ts";
export { validateVideoFile } from "./video-rules.ts";
async function folder(name: string, parent?: string): Promise<string> {
  const headers = { Authorization: pandaApiKey(), "Content-Type": "application/json" };
  const list = await fetch(`https://api-v2.pandavideo.com.br/folders${parent ? `?parent_folder_id=${encodeURIComponent(parent)}` : ""}`, { headers });
  if (!list.ok) throw new Error("Não foi possível consultar as pastas do Panda Video.");
  const data = await list.json();
  const found = (data.folders ?? data).find((f: any) => f.name === name && (f.parent_folder_id ?? null) === (parent ?? null));
  if (found?.id) return found.id;
  const res = await fetch("https://api-v2.pandavideo.com.br/folders", { method: "POST", headers, body: JSON.stringify({ name, ...(parent ? { parent_folder_id: parent } : {}) }) });
  if (!res.ok) throw new Error("Não foi possível criar a pasta do profissional no Panda Video.");
  const created = await res.json();
  const id = created.id ?? created.folder?.id;
  if (!id) throw new Error("Panda Video não confirmou a pasta. Envio interrompido.");
  return id;
}
export async function sendCaseVideo(file: File, author: { name: string; lead_id: string }, title: string, id: string) {
  const root = await folder("# - Videos dos casos clínicos Kols");
  const folderId = await folder(professionalVideoFolder(author.name, author.lead_id), root);
  await uploadTestimonialVideo({ body: file.stream(), sizeBytes: file.size, filename: file.name, title, description: "Documentação de caso clínico / Step by step", videoId: id, folderId });
  const state = await getPandaVideo(id).catch(() => null);
  if (state?.folder_id && state.folder_id !== folderId) throw new Error("Panda Video informou uma pasta diferente. Confira o envio com a equipe.");
  return { panda_id: id, panda_folder_id: folderId, url: state?.video_player ?? "", panda_status: state?.video_player ? "ready" : "processing", original_filename: file.name };
}