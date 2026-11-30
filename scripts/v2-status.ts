/**
 * v2 status tracker: regenerates `docs/nov_30/STATUS.md` from two sources.
 *
 *   1. The plan. Every `## S<stage>.<phase> <title>` heading in
 *      `docs/nov_30/implementation_plan/stage-*.md` is a phase. Adding a heading
 *      adds a row, so the tracker never drifts from the plan.
 *   2. Git history. Commit-message trailers set a phase's status:
 *
 *        Phase: S3.2            started (in progress)
 *        Phase-Done: S3.2       implemented
 *        Phase-Blocked: S3.2    blocked (say why in the commit body)
 *        Phase-Reopen: S3.2     back to in progress
 *        Gate-Passed: 3         stage 3 exit gate passed
 *
 *      Several ids may share one trailer, comma-separated: `Phase-Done: S1.3, S1.4`.
 *      Trailers are applied oldest → newest, so the latest one wins.
 *
 * Nothing is marked by hand: commit with the trailer and the next run (local, or
 * the `v2-status` CI job on push) rewrites STATUS.md.
 *
 *   pnpm v2:status            rewrite STATUS.md
 *   pnpm v2:status --check    exit 1 if STATUS.md is stale (no write)
 */
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';

export type PhaseState = 'not_started' | 'in_progress' | 'blocked' | 'done';

export interface Phase {
  id: string; // "S3.2"
  stage: number;
  title: string;
  file: string;
}

export interface Stage {
  number: number;
  title: string;
  file: string;
  phases: Phase[];
}

export interface PhaseStatus {
  state: PhaseState;
  commits: string[]; // short shas, oldest first
  updated: string | null; // YYYY-MM-DD of the latest trailer
}

export interface Commit {
  sha: string;
  date: string;
  body: string;
}

const ROOT = resolve(import.meta.dirname, '..');
const PLAN_DIR = join(ROOT, 'docs/nov_30/implementation_plan');
const OUT = join(ROOT, 'docs/nov_30/STATUS.md');

const PHASE_HEADING = /^## (S(\d+)\.(\d+))\s+(.+?)\s*$/;
const STAGE_TITLE = /^# Stage (\d+):\s*(.+?)\s*$/;
const TRAILER = /^(Phase|Phase-Done|Phase-Blocked|Phase-Reopen|Gate-Passed):\s*(.+?)\s*$/i;

export function parsePlan(files: { name: string; text: string }[]): Stage[] {
  const stages: Stage[] = [];
  for (const { name, text } of files) {
    let stage: Stage | null = null;
    for (const line of text.split('\n')) {
      const t = STAGE_TITLE.exec(line);
      if (t && !stage) {
        stage = { number: Number(t[1]), title: t[2], file: name, phases: [] };
        continue;
      }
      const p = PHASE_HEADING.exec(line);
      if (p && stage) {
        stage.phases.push({ id: p[1], stage: Number(p[2]), title: p[4].replace(/`/g, ''), file: name });
      }
    }
    if (stage) stages.push(stage);
  }
  return stages.sort((a, b) => a.number - b.number);
}

/** `commits` must be oldest first. */
export function applyTrailers(
  stages: Stage[],
  commits: Commit[],
): { phases: Map<string, PhaseStatus>; gates: Map<number, string>; unknown: string[] } {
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
        if (key === 'gate-passed') {
          const n = Number(raw.replace(/^S/i, ''));
          if (Number.isInteger(n)) gates.set(n, c.date);
          continue;
        }
        const id = raw.toUpperCase();
        const st = phases.get(id);
        if (!st) {
          unknown.add(id);
          continue;
        }
        if (key === 'phase') {
          if (st.state !== 'done') st.state = 'in_progress';
        } else if (key === 'phase-done') st.state = 'done';
        else if (key === 'phase-blocked') st.state = 'blocked';
        else if (key === 'phase-reopen') st.state = 'in_progress';
        if (!st.commits.includes(c.sha)) st.commits.push(c.sha);
        st.updated = c.date;
      }
    }
  }
  return { phases, gates, unknown: [...unknown].sort() };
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

export function render(
  stages: Stage[],
  result: ReturnType<typeof applyTrailers>,
): string {
  const { phases, gates, unknown } = result;
  const all = stages.flatMap((s) => s.phases);
  const doneAll = all.filter((p) => phases.get(p.id)!.state === 'done').length;

  const out: string[] = [];
  out.push('# Gezalink v2: implementation status');
  out.push('');
  out.push('<!-- GENERATED by scripts/v2-status.ts — do not edit by hand. -->');
  out.push('<!-- Mark progress with commit trailers (see the bottom of this file), then run `pnpm v2:status`. -->');
  out.push('');
  out.push(`**Overall:** \`${bar(doneAll, all.length, 30)}\` ${doneAll}/${all.length} phases (${pct(doneAll, all.length)})`);
  out.push('');
  out.push('| Stage | Theme | Progress | Phases done | Exit gate |');
  out.push('|---|---|---|---|---|');
  for (const s of stages) {
    const d = s.phases.filter((p) => phases.get(p.id)!.state === 'done').length;
    const gate = gates.has(s.number) ? `✅ ${gates.get(s.number)}` : d === s.phases.length && d > 0 ? '🟡 phases done, gate pending' : '⬜';
    out.push(`| ${s.number} | [${s.title}](implementation_plan/${s.file}) | \`${bar(d, s.phases.length, 10)}\` ${pct(d, s.phases.length)} | ${d}/${s.phases.length} | ${gate} |`);
  }
  out.push('');

  for (const s of stages) {
    out.push(`## Stage ${s.number}: ${s.title}`);
    out.push('');
    out.push('| Phase | Title | Status | Updated | Commits |');
    out.push('|---|---|---|---|---|');
    for (const p of s.phases) {
      const st = phases.get(p.id)!;
      const commits = st.commits.length ? st.commits.map((c) => `\`${c}\``).join(' ') : '';
      out.push(`| ${p.id} | ${p.title} | ${ICON[st.state]} | ${st.updated ?? ''} | ${commits} |`);
    }
    out.push(`| Gate | Stage ${s.number} exit gate | ${gates.has(s.number) ? '✅ Passed' : '⬜ Not passed'} | ${gates.get(s.number) ?? ''} | |`);
    out.push('');
  }

  if (unknown.length) {
    out.push('## Unknown phase ids in commit trailers');
    out.push('');
    out.push(`These trailers name a phase that has no heading in the plan: ${unknown.map((u) => `\`${u}\``).join(', ')}.`);
    out.push('');
  }

  out.push('## How to update');
  out.push('');
  out.push('Add trailers to the commit message (the last lines of the message), then run `pnpm v2:status` (CI also runs it on every push to `main` / `v2/main`):');
  out.push('');
  out.push('```text');
  out.push('feat(billing): S4.2 orders, manual payments and receipts');
  out.push('');
  out.push('Phase-Done: S4.2');
  out.push('```');
  out.push('');
  out.push('`Phase: <id>` = started · `Phase-Done: <id>` = implemented · `Phase-Blocked: <id>` = blocked · `Phase-Reopen: <id>` = reopened · `Gate-Passed: <stage>` = the stage exit gate passed. Several ids can be comma-separated.');
  out.push('');
  return out.join('\n');
}

function readPlanFiles(): { name: string; text: string }[] {
  return readdirSync(PLAN_DIR)
    .filter((f) => /^stage-\d+.*\.md$/.test(f))
    .map((name) => ({ name, text: readFileSync(join(PLAN_DIR, name), 'utf8') }));
}

function readCommits(): Commit[] {
  let raw = '';
  try {
    raw = execFileSync(
      'git',
      ['log', '--reverse', '--date=short', '--format=%h%x1f%ad%x1f%B%x1e', '-E', '--grep=^(Phase|Phase-Done|Phase-Blocked|Phase-Reopen|Gate-Passed):', '-i'],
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
  const stages = parsePlan(readPlanFiles());
  const md = render(stages, applyTrailers(stages, readCommits()));
  const check = process.argv.includes('--check');
  const current = existsSync(OUT) ? readFileSync(OUT, 'utf8') : '';
  if (check) {
    if (current !== md) {
      console.error('docs/nov_30/STATUS.md is stale. Run `pnpm v2:status`.');
      process.exit(1);
    }
    console.log('STATUS.md is up to date.');
    return;
  }
  if (current !== md) writeFileSync(OUT, md);
  console.log(current === md ? 'STATUS.md unchanged.' : 'STATUS.md updated.');
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) main();
