# Workflow v2 backfill report — FINAL (Stage 5.1)

- Started: 2026-10-08T13:05:52.661Z
- Mode: APPLY (committed)
- Step 0 snapshot at: 2026-10-08T13:05:54.050901Z

| Step | Processed | Mapped | Skipped |
|---|---|---|---|
| 0. archive | 42 | 42 | 0 |
| 1. customers (from leads) | 6 | 6 | 0 |
| 2+3. requirements + advisor history | 4 | 4 | 0 |
| 4. requirement_listings | 6 | 6 | 0 |
| 5. contact_attempts -> inquiries | 27 | 27 | 0 |
| 6. originating inquiries (leads without a converted attempt) | 1 | 1 | 0 |
| 7. legacy timeline activities | 9 | 9 | 0 |
| 8. offers | 3 | 3 | 0 |
| 8b. lead-less offers -> requirements | 3 | 3 | 0 |
| 9. showing_requests | 3 | 3 | 0 |
| 10. agreements | 0 | 0 | 0 |
| 11. listing_transactions | 1 | 1 | 0 |
| 12. lister_verification_tasks | 1 | 1 | 0 |
| 13a. callbacks -> follow_ups | 0 | 0 | 0 |
| 13b. offer_advisor_actions -> activities | 0 | 0 | 0 |
| 13c. lead_submission_log | 1 | 1 | 0 |
| 14. expiry clock reset | 2 | 2 | 0 |
