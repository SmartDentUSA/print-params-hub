import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { companyHistoryScope } from "./company-history.ts";
const rows = [
  { id: "new", company_id: "jmb", lead_id: "accountant", owner_id: 1, owner_name: "Janaina" },
  { id: "won", company_id: "jmb", lead_id: "marcio", owner_id: 2, owner_name: "Lucas" },
  { id: "old", company_id: "jmb", lead_id: "marcio", owner_id: 2, owner_name: "Lucas" },
  { id: "other", company_id: "other", lead_id: "stranger", owner_id: 1, owner_name: "Janaina" },
];
Deno.test("organization history joins distinct contacts of the same company without merging them", () => {
  const result = companyHistoryScope({ isAdmin: true, ownerId: null, name: null }, "jmb", rows);
  assertEquals(result.deals.map((d) => d.id), ["new", "won", "old"]);
  assertEquals(result.leadIds, ["accountant", "marcio"]);
});
Deno.test("company membership never grants another seller's history", () => {
  const result = companyHistoryScope({ isAdmin: false, ownerId: 1, name: "Janaina" }, "jmb", rows);
  assertEquals(result.deals.map((d) => d.id), ["new"]);
  assertEquals(result.leadIds, ["accountant"]);
});
Deno.test("a contact shared with an unauthorized deal does not expose its timeline", () => {
  const result = companyHistoryScope({ isAdmin: false, ownerId: 1, name: "Janaina" }, "jmb", [...rows, { ...rows[1], id: "shared", lead_id: "accountant" }]);
  assertEquals(result.leadIds, []);
});
