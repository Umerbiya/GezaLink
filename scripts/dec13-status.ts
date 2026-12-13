/**
 * Dec-13 remediation tracker: regenerates `docs/dec_13/STATUS.md` from three sources.
 *
 *   1. The plan. `docs/dec_13/implementation_plan/stage-*.md`: each file's `# Stage <N>: <title>` is a stage and
 *      every `## R<N>.<n> <title>` heading under it is a phase. A phase's bullet lines are read too:
 *        - **Type:** build | cleanup | ops | tooling
 *        - **Resolves:** AUD-001, AUD-020
 *        - **Depends on:** R1.1, R1.3        (or "none")
 *        - **Decision:** DEC-3               (optional)
 *      Adding a heading adds a row, so the tracker never drifts from the plan.
 *   2. The findings. The summary table of `docs/dec_13/audit_report.md` (rows `| AUD-NNN | <severity> | …`).
 *      A finding is closed when every phase that lists it under Resolves is done.
 *   3. Git history. Commit-message trailers (their own namespace, separate from v2's `Phase:` and dec-8's `Module:`):
 *
 *        Dec13: R2.3            started (in progress)
 *        Dec13-Done: R2.3       implemented
 *        Dec13-Blocked: R2.3    blocked (say why in the commit body)
 *        Dec13-Reopen: R2.3     back to in progress
 *        Dec13-Gate: 2          stage 2 exit gate passed
 *
 *      Several ids may share one trailer, comma-separated. Trailers apply oldest to newest, so the latest wins.
 *
 *   pnpm dec13:status            rewrite STATUS.md
 *   pnpm dec13:status --check    exit 1 if STATUS.md is stale (no write)
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

export type PhaseState = 'not_started' | 'in_progress' | 'blocked' | 'done';
export type Severity = 'Critical' | 'High' | 'Medium' | 'Low';

export interface Phase {
  id: string; // "R2.3"
  stage: number;
  title: string;
  type: string;
  resolves: string[];
  dependsOn: string[];
  decisions: string[];
  file: string;
}

export interface Stage {
  number: number;
  title: string;
  file: string;
  phases: Phase[];
}

export interface Finding {
  id: string;
  severity: Severity;
  title: string;
}

export interface PhaseStatus {
  state: PhaseState;
  commits: string[];
  updated: string | null;
}

export interface Commit {
  sha: string;
  date: string;
  body: string;
}

export interface TrailerResult {
  phases: Map<string, PhaseStatus>;
  gates: Map<number, string>;
  unknown: string[];
}

const ROOT = resolve(import.meta.dirname, '..');
const DIR = join(ROOT, 'docs/dec_13');
const PLAN_DIR = join(DIR, 'implementation_plan');
const OUT = join(DIR, 'STATUS.md');

const STAGE_TITLE = /^# Stage (\d+):\s*(.+?)\s*$/;
const PHASE_HEADING = /^## (R(\d+)\.(\d+))\s+(.+?)\s*$/;
const TRAILER = /^(Dec13|Dec13-Done|Dec13-Blocked|Dec13-Reopen|Dec13-Gate):\s*(.+?)\s*$/i;
const FINDING_ID = /\bAUD-\d{3}\b/g;
const SEVERITIES: Severity[] = ['Critical', 'High', 'Medium', 'Low'];

export function parsePlan(files: { name: string; text: string }[]): Stage[] {
  const stages: Stage[] = [];
  for (const { name, text } of files) {
    let stage: Stage | null = null;
    let phase: Phase | null = null;
    for (const line of text.split('\n')) {
      const t = STAGE_TITLE.exec(line);
      if (t && !stage) {
        stage = { number: Number(t[1]), title: t[2], file: name, phases: [] };
        continue;
      }
      if (!stage) continue;
      const p = PHASE_HEADING.exec(line);
      if (p) {
        phase = {
          id: p[1],
          stage: Number(p[2]),
          title: p[4].replace(/`/g, ''),
          type: '',
          resolves: [],
          dependsOn: [],
          decisions: [],
          file: name,
        };
        stage.phases.push(phase);
        continue;
      }
      if (/^#{1,2} /.test(line)) {
        phase = null; // "## Exit gate" and any other section ends the phase's metadata
        continue;
      }
      if (!phase) continue;
      const type = /^- \*\*Type:\*\*\s*(.+)$/.exec(line);
      if (type) phase.type = type[1].trim().split(/\s+/)[0].toLowerCase();
      const res = /^- \*\*Resolves:\*\*\s*(.+)$/.exec(line);
      if (res) phase.resolves = [...new Set(res[1].match(FINDING_ID) ?? [])];
      const dep = /^- \*\*Depends on:\*\*\s*(.+)$/.exec(line);
      if (dep) phase.dependsOn = [...new Set(dep[1].match(/\bR\d+\.\d+\b/g) ?? [])];
      const dec = /^- \*\*Decision:\*\*\s*(.+)$/.exec(line);
      if (dec) phase.decisions = [...new Set(dec[1].match(/\bDEC-\d+\b/g) ?? [])];
    }
    if (stage) stages.push(stage);
  }
  return stages.sort((a, b) => a.number - b.number);
}

/** Rows of the audit's summary table: `| AUD-NNN | <severity> | <category> | <title> | …`. Other tables are ignored. */
export function parseFindings(report: string): Finding[] {
  const out = new Map<string, Finding>();
  for (const line of report.split('\n')) {
    if (!line.startsWith('|')) continue;
    const cells = line.split('|').slice(1, -1).map((c) => c.replace(/\*/g, '').trim());
    if (cells.length < 4 || !/^AUD-\d{3}$/.test(cells[0])) continue;
    const severity = SEVERITIES.find((s) => s === cells[1]);
    if (!severity) continue;
    out.set(cells[0], { id: cells[0], severity, title: cells[3] });
  }
  return [...out.values()].sort((a, b) => a.id.localeCompare(b.id));
}

/** `commits` must be oldest first. */
export function applyTrailers(stages: Stage[], commits: Commit[]): TrailerResult {
  const phases = new Map<string, PhaseStatus>();
  for (const s of stages) for (const p of s.phases) phases.set(p.id, { state: 'not_started', commits: [], updated: null });
  const gates = new Map<number, string>();
  const unknown = new Set<string>();

  for (const c of commits) {
    for (const line of c.body.split('\n')) {
      const m = TRAILER.exec(line.trim());
      if (!m) continue;
      const key = m[1].toLowerCase();
      for (const raw of m[2].split(/[,\s]+/).filter(Boolean)) {
        if (key === 'dec13-gate') {
          const n = Number(raw.replace(/^(stage)?/i, ''));
          if (Number.isInteger(n)) gates.set(n, c.date);
          continue;
        }
        const id = raw.toUpperCase();
        const st = phases.get(id);
        if (!st) {
          unknown.add(id);
          continue;
        }
        if (key === 'dec13') {
          if (st.state !== 'done') st.state = 'in_progress';
        } else if (key === 'dec13-done') st.state = 'done';
        else if (key === 'dec13-blocked') st.state = 'blocked';
        else if (key === 'dec13-reopen') st.state = 'in_progress';
        if (!st.commits.includes(c.sha)) st.commits.push(c.sha);
        st.updated = c.date;
      }
    }
  }
  return { phases, gates, unknown: [...unknown].sort() };
}

export function findingOwners(stages: Stage[]): Map<string, string[]> {
  const owners = new Map<string, string[]>();
  for (const s of stages) for (const p of s.phases) for (const f of p.resolves) owners.set(f, [...(owners.get(f) ?? []), p.id]);
  return owners;
}

export function closedFindings(stages: Stage[], phases: Map<string, PhaseStatus>): Set<string> {
  const closed = new Set<string>();
  for (const [f, ids] of findingOwners(stages)) if (ids.every((id) => phases.get(id)?.state === 'done')) closed.add(f);
  return closed;
}

/** Phases that can start now: not done, not blocked, every dependency done. */
export function readyPhases(stages: Stage[], phases: Map<string, PhaseStatus>): Phase[] {
  return stages
    .flatMap((s) => s.phases)
    .filter((p) => {
      const st = phases.get(p.id)!.state;
      return st !== 'done' && st !== 'blocked' && p.dependsOn.every((d) => phases.get(d)?.state === 'done');
    });
}

const ICON: Record<PhaseState, string> = {
  done: '✅ Done',
  in_progress: '🟡 In progress',
  blocked: '⛔ Blocked',
  not_started: '⬜ Not started',
};

function bar(done: number, total: number, width = 20): string {
  const filled = total === 0 ? 0 : Math.round((done / total) * width);
  return '█'.repeat(filled) + '░'.repeat(width - filled);
}

function pct(done: number, total: number): string {
  return total === 0 ? '0%' : `${Math.round((done / total) * 100)}%`;
}

export function render(stages: Stage[], result: TrailerResult, findings: Finding[] = []): string {
  const { phases, gates, unknown } = result;
  const all = stages.flatMap((s) => s.phases);
  const isDone = (id: string) => phases.get(id)?.state === 'done';
  const doneAll = all.filter((p) => isDone(p.id)).length;
  const owners = findingOwners(stages);
  const closed = closedFindings(stages, phases);
  const unassigned = findings.filter((f) => !owners.has(f.id));
  const known = new Set(findings.map((f) => f.id));
  const strayResolves = [...owners.keys()].filter((f) => findings.length && !known.has(f)).sort();

  const out: string[] = [];
  out.push('# Gezalink dec-13 remediation: status');
  out.push('');
  out.push('<!-- GENERATED by scripts/dec13-status.ts — do not edit by hand. -->');
  out.push('<!-- Mark progress with commit trailers (see the bottom of this file), then run `pnpm dec13:status`. -->');
  out.push('');
  out.push('Plan: [implementation_plan/](implementation_plan/README.md) · findings: [audit_report.md](audit_report.md) · prompts: [prompt.md](prompt.md)');
  out.push('');
  out.push(`**Phases:** \`${bar(doneAll, all.length, 30)}\` ${doneAll}/${all.length} (${pct(doneAll, all.length)})`);
  out.push('');
  const fc = findings.filter((f) => closed.has(f.id)).length;
  out.push(`**Findings closed:** \`${bar(fc, findings.length, 30)}\` ${fc}/${findings.length} (${pct(fc, findings.length)})` +
    (unassigned.length ? `. Not in any phase: ${unassigned.map((u) => `\`${u.id}\``).join(', ')}.` : '.'));
  out.push('');

  if (findings.length) {
    out.push('| Severity | Closed | Open |');
    out.push('|---|---|---|');
    for (const sev of SEVERITIES) {
      const fs = findings.filter((f) => f.severity === sev);
      if (!fs.length) continue;
      const c = fs.filter((f) => closed.has(f.id)).length;
      out.push(`| ${sev} | \`${bar(c, fs.length, 10)}\` ${c}/${fs.length} | ${fs.length - c} |`);
    }
    out.push('');
    const urgent = findings.filter((f) => (f.severity === 'Critical' || f.severity === 'High') && !closed.has(f.id));
    if (urgent.length) {
      out.push('**Open Critical and High findings:**');
      out.push('');
      for (const f of urgent) out.push(`- \`${f.id}\` (${f.severity}) ${f.title}: ${(owners.get(f.id) ?? ['no phase']).join(', ')}`);
      out.push('');
    }
  }

  const ready = readyPhases(stages, phases);
  out.push('**Ready to start** (every dependency done):' + (ready.length ? '' : ' none.'));
  out.push('');
  for (const p of ready) {
    const st = phases.get(p.id)!.state;
    const dec = p.decisions.length ? ` (needs ${p.decisions.join(', ')})` : '';
    out.push(`- ${p.id} ${p.title}${st === 'in_progress' ? ' (in progress)' : ''}${dec}`);
  }
  out.push('');

  out.push('| Stage | Theme | Progress | Phases done | Exit gate |');
  out.push('|---|---|---|---|---|');
  for (const s of stages) {
    const d = s.phases.filter((p) => isDone(p.id)).length;
    const n = s.phases.length;
    const gate = gates.has(s.number) ? `✅ ${gates.get(s.number)}` : d === n && n > 0 ? '🟡 phases done, gate pending' : '⬜';
    out.push(`| ${s.number} | [${s.title}](implementation_plan/${s.file}) | \`${bar(d, n, 10)}\` ${pct(d, n)} | ${d}/${n} | ${gate} |`);
  }
  out.push('');

  for (const s of stages) {
    out.push(`## Stage ${s.number}: ${s.title}`);
    out.push('');
    out.push('| Phase | Title | Type | Status | Depends on | Decision | Resolves | Updated | Commits |');
    out.push('|---|---|---|---|---|---|---|---|---|');
    for (const p of s.phases) {
      const st = phases.get(p.id)!;
      const waiting = p.dependsOn.filter((d) => !isDone(d));
      const deps = p.dependsOn.length ? p.dependsOn.map((d) => (isDone(d) ? `${d} ✅` : d)).join(', ') : 'none';
      const status = st.state === 'not_started' && waiting.length ? `${ICON.not_started} (waits for ${waiting.join(', ')})` : ICON[st.state];
      const commits = st.commits.map((c) => `\`${c}\``).join(' ');
      out.push(`| ${p.id} | ${p.title} | ${p.type} | ${status} | ${deps} | ${p.decisions.join(', ')} | ${p.resolves.join(', ')} | ${st.updated ?? ''} | ${commits} |`);
    }
    out.push(`| Gate | Stage ${s.number} exit gate | | ${gates.has(s.number) ? '✅ Passed' : '⬜ Not passed'} | | | | ${gates.get(s.number) ?? ''} | |`);
    out.push('');
  }

  if (unknown.length) {
    out.push('## Unknown phase ids in commit trailers');
    out.push('');
    out.push(`These trailers name a phase that has no heading in the plan: ${unknown.map((u) => `\`${u}\``).join(', ')}.`);
    out.push('');
  }
  if (strayResolves.length) {
    out.push('## Resolves lines that name no finding of the audit');
    out.push('');
    out.push(strayResolves.map((f) => `\`${f}\``).join(', '));
    out.push('');
  }

  out.push('## How to update');
  out.push('');
  out.push('Add trailers as the last lines of the commit message, then run `pnpm dec13:status` and commit the regenerated file:');
  out.push('');
  out.push('```text');
  out.push('fix(notifications): R2.2 never re-send an auth code');
  out.push('');
  out.push('Dec13-Done: R2.2');
  out.push('```');
  out.push('');
  out.push('`Dec13: <id>` = started · `Dec13-Done: <id>` = implemented · `Dec13-Blocked: <id>` = blocked (reason in the body) · `Dec13-Reopen: <id>` = reopened · `Dec13-Gate: <stage>` = stage exit gate passed. Several ids can be comma-separated.');
  out.push('');
  return out.join('\n');
}

function readCommits(): Commit[] {
  let raw = '';
  try {
    raw = execFileSync(
      'git',
      ['log', '--reverse', '--date=short', '--format=%h%x1f%ad%x1f%B%x1e', '-E', '--grep=^Dec13(-Done|-Blocked|-Reopen|-Gate)?:', '-i'],
      { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 },
    );
  } catch {
    return [];
  }
  return raw
    .split('\x1e')
    .map((r) => r.replace(/^\n/, ''))
    .filter(Boolean)
    .map((r) => {
      const [sha, date, body] = r.split('\x1f');
      return { sha, date, body: body ?? '' };
    });
}

function main(): void {
  const files = readdirSync(PLAN_DIR)
    .filter((f) => /^stage-\d+.*\.md$/.test(f))
    .map((name) => ({ name, text: readFileSync(join(PLAN_DIR, name), 'utf8') }));
  const stages = parsePlan(files);
  const findings = parseFindings(readFileSync(join(DIR, 'audit_report.md'), 'utf8'));
  const md = render(stages, applyTrailers(stages, readCommits()), findings);
  const check = process.argv.includes('--check');
  const current = existsSync(OUT) ? readFileSync(OUT, 'utf8') : '';
  if (check) {
    if (current !== md) {
      console.error('docs/dec_13/STATUS.md is stale. Run `pnpm dec13:status`.');
      process.exit(1);
    }
    console.log('STATUS.md is up to date.');
    return;
  }
  if (current !== md) writeFileSync(OUT, md);
  console.log(current === md ? 'STATUS.md unchanged.' : 'STATUS.md updated.');
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) main();
