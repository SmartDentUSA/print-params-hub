import { assertEquals, assert } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { sendCaseVideo } from "./panda.ts";
Deno.test("Panda reutiliza a pasta do autor e envia TUS com destino explícito", async () => {
  const original = globalThis.fetch;
  const oldKey = Deno.env.get("PANDAVIDEO_API_KEY");
  Deno.env.set("PANDAVIDEO_API_KEY", "test-only-not-a-real-key");
  let sent = false;
  globalThis.fetch = ((input: any, init: any) => {
    const url = String(input);
    if (url.includes("/hosts/uploader")) return Promise.resolve(Response.json({ hosts: [{ url: "https://uploader.example.test" }] }));
    if (url.endsWith("/files")) {
      assert(init.headers["Upload-Metadata"].includes(`folder_id ${btoa("author-folder")}`));
      assertEquals(init.headers["Upload-Length"], "3"); sent = true;
      return Promise.resolve(new Response(null, { status: 201 }));
    }
    if (url.includes("/videos/")) return Promise.resolve(Response.json({ id: "v1", folder_id: "author-folder", video_player: "https://player-vz-test.tv.pandavideo.com.br/embed/?v=abcdef" }));
    if (url.includes("parent_folder_id=root-folder")) return Promise.resolve(Response.json([{ id: "author-folder", name: "Ana — lead-a", parent_folder_id: "root-folder" }]));
    return Promise.resolve(Response.json([{ id: "root-folder", name: "# - Videos dos casos clínicos Kols", parent_folder_id: null }]));
  }) as typeof fetch;
  try {
    const result = await sendCaseVideo(new File(["abc"], "teste.mp4", { type: "video/mp4" }), { name: "Ana", lead_id: "lead-a" }, "Caracterização", "v1");
    assert(sent); assertEquals(result.panda_folder_id, "author-folder"); assertEquals(result.panda_status, "ready");
  } finally { globalThis.fetch = original; if (oldKey) Deno.env.set("PANDAVIDEO_API_KEY", oldKey); else Deno.env.delete("PANDAVIDEO_API_KEY"); }
});
