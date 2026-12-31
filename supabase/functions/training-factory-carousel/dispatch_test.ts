import { assertEquals, assertThrows } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { slideDispatchHeaders } from "./dispatch.ts";
import { requireStaffOrService } from "../_shared/require-staff.ts";
Deno.test("slides 2..9 use server credentials accepted by the staff guard", async () => {
  const prevService = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const prevAnon = Deno.env.get("SUPABASE_ANON_KEY");
  const prevUrl = Deno.env.get("SUPABASE_URL");
  try {
    Deno.env.set("SUPABASE_SERVICE_ROLE_KEY", "synthetic-service-key");
    Deno.env.set("SUPABASE_ANON_KEY", "synthetic-anon-key");
    Deno.env.set("SUPABASE_URL", "https://example.invalid");
    for (let n = 2; n <= 9; n++) {
      const req = new Request("https://example.invalid", { method: "POST", headers: slideDispatchHeaders("synthetic-service-key"), body: JSON.stringify({ run_id: "synthetic", slide: n }) });
      assertEquals(await requireStaffOrService(req), null);
    }
    const anon = new Request("https://example.invalid", { headers: { Authorization: "Bearer synthetic-anon-key" } });
    assertEquals((await requireStaffOrService(anon))?.status, 401);
  } finally {
    for (const [key, value] of [["SUPABASE_SERVICE_ROLE_KEY", prevService], ["SUPABASE_ANON_KEY", prevAnon], ["SUPABASE_URL", prevUrl]]) {
      if (value === undefined) Deno.env.delete(key!); else Deno.env.set(key!, value);
    }
  }
});
Deno.test("missing server key fails before claiming dispatch", () => { assertThrows(() => slideDispatchHeaders("")); });
