import { test } from "node:test";
import assert from "node:assert/strict";
import { withoutUntouchedVideos } from "./courseVideoDraft.ts";

test("vídeo não alterado na edição fica fora do salvamento (não devolve o antigo)", () => {
  const opened = { id: "1", video_url: "antigo", reels_video_url: "v-antigo" };
  const out = withoutUntouchedVideos({ id: "1", title: "Curso", video_url: "antigo", reels_video_url: "v-antigo" }, opened);
  assert.deepEqual(out, { id: "1", title: "Curso" });
});

test("vídeo trocado na edição é salvo", () => {
  const opened = { video_url: "antigo", reels_video_url: null };
  const out = withoutUntouchedVideos({ title: "Curso", video_url: "novo", reels_video_url: null }, opened);
  assert.deepEqual(out, { title: "Curso", video_url: "novo" });
});

test("vídeo removido na edição é salvo vazio; curso novo envia tudo", () => {
  assert.deepEqual(withoutUntouchedVideos({ video_url: null }, { video_url: "antigo" }), { video_url: null });
  assert.deepEqual(withoutUntouchedVideos({ video_url: "novo", reels_video_url: null }, null), { video_url: "novo", reels_video_url: null });
});
