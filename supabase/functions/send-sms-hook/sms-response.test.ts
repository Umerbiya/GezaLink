// Unit tests for SMS Ethiopia response interpretation.
// Run:  deno test supabase/functions/send-sms-hook/sms-response.test.ts
import { assert, assertFalse } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { isSmsEthiopiaDelivered } from "./sms-response.ts";

Deno.test("accepts the real SMS Ethiopia acceptance payload (sent:true, id:0)", () => {
  // The exact body that previously caused a false failure/500.
  assert(isSmsEthiopiaDelivered({ sent: true, id: 0, description: "Accepted for delivery" }));
});

Deno.test("accepts an 'Accepted for delivery' description alone", () => {
  assert(isSmsEthiopiaDelivered({ description: "Accepted for delivery" }));
});

Deno.test("accepts the legacy {status:'success'} shape", () => {
  assert(isSmsEthiopiaDelivered({ status: "success" }));
});

Deno.test("rejects an explicit failure payload", () => {
  assertFalse(isSmsEthiopiaDelivered({ sent: false, description: "Invalid number" }));
});

Deno.test("rejects an empty / unknown payload", () => {
  assertFalse(isSmsEthiopiaDelivered({}));
});
