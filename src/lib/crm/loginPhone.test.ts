import { test } from "node:test";
import assert from "node:assert/strict";
import { restoredCrmPhone, validCrmPhone } from "./loginPhone";

test("international remembered phone retains Portugal country code and every digit", () => {
  assert.deepEqual(restoredCrmPhone("351912345678", "351"), { phone: "351912345678", countryCode: "351" });
  assert.equal(validCrmPhone("351912345678", "351"), true);
});
test("US phone is accepted without the Brazilian local length requirement", () => {
  assert.equal(validCrmPhone("14155552671", "1"), true);
  assert.equal(validCrmPhone("1", "1"), false);
});
test("legacy remembered Brazilian local phone receives its DDI once", () => {
  assert.deepEqual(restoredCrmPhone("11987654321", null), { phone: "5511987654321", countryCode: "55" });
  assert.deepEqual(restoredCrmPhone("5511987654321", null), { phone: "5511987654321", countryCode: "55" });
});