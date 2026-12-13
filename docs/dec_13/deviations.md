# dec-13 deviations and decisions

One `## R<stage>.<n>` heading per phase. Record each decision answer (DEC-n), and each place where the code contradicted the audit or the phase, with what was done instead.

## R1.1

- **DEC-3 (branch strategy):** owner chose the default: push `v2/overnight-20261130` as is, PR into `v2/main`, merge once CI is green, fast-forward `main` at the release.
- The branch was pushed with `git push -u origin v2/overnight-20261130` after the owner's explicit yes (190 commits ahead of `origin/v2/main`; HEAD `ef4c67d` was on no remote branch before).
- The dec-13 tracking tooling (`docs/dec_13/`, `scripts/dec13-status.ts` and its test, the `dec13:status` script) was uncommitted and not part of the contact-preferences feature. Owner chose a separate commit for it.
