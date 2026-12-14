# Release rehearsal logs (dec-13 R5.2)

One directory per run of `infra/scripts/rehearse-release.sh`, named `<UTC stamp>-<commit>`. Each holds `rehearsal.log` (the whole terminal output), `summary.tsv`, the per-migration timings, the row counts and id fingerprints before and after, the lock samples and probes, the guard graph and, after a drain, `drain.tsv`. **They carry no personal data**: the database is anonymized first, the scripts print counts only, and the run ends by searching the output for e-mail addresses and phone numbers.

| Path | What it is |
|---|---|
| `guard-graph-expected.tsv` | The status guard graph this commit's migrations produce (entity, edges, fingerprint). `rehearse-release.sh` compares the migrated database with it. Regenerate it only when a migration changes an edge on purpose. |
| `local-scratch/` | **Not the acceptance evidence.** The same scripts run on a developer workstation against a scratch Postgres 17 of **synthetic** data (4,005 profiles, 6,000 listings, 30,000 photos, a fake `archive_v1`), built from the repository's own baseline. It proves the scripts work and gives a floor for the timings. `migrate/` is the full run with `--skip-drain`, `drain/` is `--drain-only` against the real `apps/api` (no media bucket, so all 20,000 photo jobs are parked after 5 attempts), `anonymize-report.txt` is the anonymizer's output. The fixture generator is not committed (it lives outside the Target of R5.2). |
| `<stamp>-<commit>/` | The staging runs on the anonymized production dump (added by the owner's run, B.8 of `release_runbook.md`). These are the evidence R5.2 needs. |
