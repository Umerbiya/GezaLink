# 08. Performance and reliability

No new measurement was taken. dec-13 R5.4 (load), R5.5 (restore drill) stand.

| ID | Item |
|---|---|
| OPS-01 (P2, carried from the runbook) | `ALERT_WEBHOOK_URL` is unset in production (`release_runbook.md:1110,1184`), so cron failures and outbox backlog only reach logs. |
| REL-01 (P2) | 19 commits not pushed; Google callback fix, theme default and test ids uncommitted. |
| CLN-02 (P4) | The unmarked feed reads up to 1,000 rows for installed builds that may not exist. |
| carried AUD-014 | Free-text search on an index for the v1 feed `q` (smart search is off). |
| carried AUD-022 | Deny-list on external Upstash. |

Media: private and public buckets are correctly split; the R2 endpoint was corrected on 2026-12-18 (`release_runbook.md` F.10). Video playback and CDN behaviour were not tested here.
