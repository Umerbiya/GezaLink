# Public web E2E tests

Playwright, against a running portal with seeded listings. Local or staging only; some tests write data.

```bash
pnpm --filter @Gezalink/portal test:e2e
```

| Variable | Meaning |
|---|---|
| `E2E_BASE_URL` | default `http://localhost:3000`; a remote host also needs `E2E_ALLOW_REMOTE=1` |
| `E2E_USER`, `E2E_PASSWORD` | a dedicated test account; signed-in tests are skipped without it |
| `E2E_LISTING_ID` | a listing owned by a dedicated test lister (never a real one); the test sends it a chat message |
| `E2E_STUB_MEDIA=1` | serve a placeholder for images when the media CDN is unreachable |
| `E2E_SMS_LOG` | capture file of a local SMS gateway (`{"to","message"}` per line); enables `registration-and-lister.spec.ts` |
| `E2E_EMAIL_LOG` | capture file of a local email gateway; enables `email-only.spec.ts` and (with the SMS and database ones) `verification.spec.ts` |
| `E2E_DRAIN_URL`, `E2E_CRON_SECRET` | the local API's `/internal/jobs/drain` and its secret; with the above enables `billing.spec.ts` (see its header) |
| `E2E_DB_URL` | a throwaway local database (never port 5432); enables the steps that need a moderator's decision |
| `E2E_CHANNEL` | browser channel, default the installed `chrome` |

`known-bugs.spec.ts` holds confirmed, unfixed bugs marked `test.fail()`.

`registration-and-lister.spec.ts` registers one phone account per run and creates two listings and an agency. Registration is
limited to two an hour per IP: flush the local Redis between runs.

Password recovery through the sign-in window is covered for both channels (`recoverPassword` in `fixtures.ts`).

Not covered: password reset completion, Google sign-in, offer accept and viewing
confirm (each changes state once), Amharic form validation.
