# Stage 3: publishing journey

Do not switch publishing on before Stage 1 is deployed.

## 3.1 Decide the launch path (BIZ-01, owner)
Choose: (a) switch on `v2_listing_wizard` on web, (b) publish the app first, or (c) supply by import only for now. 3.2 is required for (a). Confirm the live flag values first.

## 3.2 Web phone verification (WEB-01)
- A signed-in screen under `(member)/account` that sends a code and verifies with `updatePhoneNumber: true`, as `marketplace-app/src/services/auth-service.ts:327-335` does, through the existing rate limits.
- Point the dashboard alert, wizard gate, reveal, message, offer and viewing prompts to it.
- Tests: success records the approved `phone` verification; a number already used is refused; limits apply. Needs working SMS in production (check first).

## 3.3 Copy and docs (COPY-01, DOC-01)
- Reword the contact-gate strings (en, am, both clients) to "verify your email or phone"; keep phone-only wording where submission needs a phone. Correct `CLAUDE.md`.

## 3.4 Entry points match the flags (BIZ-01)
- While the wizard is off, hide or relabel "Create listing" on the dashboard and elsewhere. While no store link exists, `OwnerAppCta` should not offer a `gezalink://` link that cannot open.

## 3.5 Web identity and licence upload (WEB-02)
- Only before `v2_verification` is switched on: a web form over the existing services (`requestEvidenceUpload`, `submitVerification`), private bucket, CORS for PUT. Skip if the owner decides verification is app only, and record that.
