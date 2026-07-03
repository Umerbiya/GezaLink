// Unit tests for MSISDN normalization used by the SMS Ethiopia provider.
// Run:  deno test supabase/functions/send-sms-hook/phone.test.ts
import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { normalizeMsisdn } from "./phone.ts";

Deno.test("normalizeMsisdn strips '+' from E.164", () => {
  assertEquals(normalizeMsisdn("+251911639555"), "251911639555");
});

Deno.test("normalizeMsisdn passes through a bare international number", () => {
  assertEquals(normalizeMsisdn("251911639555"), "251911639555");
});

Deno.test("normalizeMsisdn promotes a local leading 0 to 251", () => {
  assertEquals(normalizeMsisdn("0911639555"), "251911639555");
});

Deno.test("normalizeMsisdn prefixes a bare 9XXXXXXXX with 251", () => {
  assertEquals(normalizeMsisdn("911639555"), "251911639555");
});

Deno.test("normalizeMsisdn strips spaces and dashes", () => {
  assertEquals(normalizeMsisdn("+251 911-639-555"), "251911639555");
  assertEquals(normalizeMsisdn("0911 639 555"), "251911639555");
  assertEquals(normalizeMsisdn("251-911-639-555"), "251911639555");
});
