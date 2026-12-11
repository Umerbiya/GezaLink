/**
 * Dec-8 remediation tracker: regenerates `docs/dec_8/STATUS.md` from two sources.
 *
 *   1. The plan. Every `## Module <N>: <title>` heading in `docs/dec_8/REMEDIATION_PLAN.md` is a
 *      module (its `Wave`, `Depends on` and `Resolves` lines are read too). Adding a heading adds a row.
 *   2. Git history. Commit-message trailers set a module's status:
 *
 *        Module: M3           started (in progress)
 *        Module-Done: M3      implemented
 *        Module-Blocked: M3   blocked (say why in the commit body)
 *        Module-Reopen: M3    back to in progress
 *
 *      Several ids may share one trailer, comma-separated. Trailers apply oldest to newest, so the
 *      latest wins. The v2 plan's `Phase:` trailers (scripts/v2-status.ts) are a separate namespace.
 *
 * Findings come from the summary matrix of `docs/dec_8/AUDIT_REPORT.md`; a finding is closed when every
 * module that lists it under `Resolves` is done.
 *
 *   pnpm dec8:status            rewrite STATUS.md
 *   pnpm dec8:status --check    exit 1 if STATUS.md is stale (no write)
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

export type ModuleState = 'not_started' | 'in_progress' | 'blocked' | 'done';

export interface Module {
  id: string; // "M3"
  number: number;
  title: string;
  wave: number;
  dependsOn: string[];
  resolves: string[]; // finding ids
  prompt: string | null; // file name in docs/dec_8/modules
}

export interface ModuleStatus {
  state: ModuleState;
  commits: string[];
  updated: string | null;
}

export interface Commit {
  sha: string;
  date: string;
  body: string;
}

export const WAVES: Record<number, string> = {
  1: 'Wave 1: independent fixes (run in parallel)',
  2: 'Wave 2: legacy removal (in sequence)',
  3: 'Wave 3: cross-app',
  4: 'Gated: needs production evidence',
  5: 'Deferred: after launch',
};

const ROOT = resolve(import.meta.dirname, '..');
const DIR = join(ROOT, 'docs/dec_8');
const OUT = join(DIR, 'STATUS.md');

const MODULE_HEADING = /^## Module (\d+):\s+(.+?)\s*$/;
const TRAILER = /^(Module|Module-Done|Module-Blocked|Module-Reopen):\s*(.+?)\s*$/i;
const FINDING = /\b(?:GAP|BUG|DEAD|COMP|PERF|OPS)-\d{3}\b/g;
const MATRIX_ROW = /^\|\s*((?:GAP|BUG|DEAD|COMP|PERF|OPS)-\d{3})\s*\|/;

export function parsePlan(plan: string, promptFiles: string[] = []): Module[] {
  const modules: Module[] = [];
  let current: Module | null = null;
  for (const line of plan.split('\n')) {
    const h = MODULE_HEADING.exec(line);
    if (h) {
      const number = Number(h[1]);
      const nn = String(number).padStart(2, '0');
      current = {
        id: `M${number}`,
        number,
        title: h[2].replace(/`/g, ''),
        wave: 1,
        dependsOn: [],
        resolves: [],
        prompt: promptFiles.find((f) => f.startsWith(`module_${nn}_`)) ?? null,
      };
      modules.push(current);
      continue;
    }
    if (!current) continue;
    if (/^## /.test(line)) {
      current = null;
      continue;
    }
    const wave = /^- \*\*Wave:\*\*\s*(\d+)/.exec(line);
    if (wave) current.wave = Number(wave[1]);
    const dep = /^- \*\*Depends on:\*\*\s*(.+)$/.exec(line);
    if (dep) current.dependsOn = [...new Set(dep[1].match(/\bM\d+\b/g) ?? [])];
    const res = /^- \*\*Resolves:\*\*\s*(.+)$/.exec(line);
    if (res) current.resolves = [...new Set(res[1].match(FINDING) ?? [])];
  }
  return modules.sort((a, b) => a.number - b.number);
}

export function parseFindings(report: string): string[] {
  const ids = new Set<string>();
  for (const line of report.split('\n')) {
    const m = MATRIX_ROW.exec(line);
    if (m) ids.add(m[1]);
  }
  return [...ids].sort();
}

/** `commits` must be oldest first. */
export function applyTrailers(modules: Module[], commits: Commit[]): { statuses: Map<string, ModuleStatus>; unknown: string[] } {
  const statuses = new Map<string, ModuleStatus>();
  for (const m of modules) statuses.set(m.id, { state: 'not_started', commits: [], updated: null });
  const unknown = new Set<string>();

  for (const c of commits) {
    for (const line of c.body.split('\n')) {
      const m = TRAILER.exec(line.trim());
      if (!m) continue;
      const key = m[1].toLowerCase();
      for (const raw of m[2].split(/[,\s]+/).filter(Boolean)) {
        const id = raw.toUpperCase();
        const st = statuses.get(id);
        if (!st) {
          unknown.add(id);
          continue;
        }
        if (key === 'module') {
          if (st.state !== 'done') st.state = 'in_progress';
        } else if (key === 'module-done') st.state = 'done';
        else if (key === 'module-blocked') st.state = 'blocked';
        else if (key === 'module-reopen') st.state = 'in_progress';
        if (!st.commits.includes(c.sha)) st.commits.push(c.sha);
        st.updated = c.date;
      }
    }
  }
  return { statuses, unknown: [...unknown].sort() };
}

const ICON: Record<ModuleState, string> = {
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

export function closedFindings(modules: Module[], statuses: Map<string, ModuleStatus>): { owners: Map<string, string[]>; closed: Set<string> } {
  const owners = new Map<string, string[]>();
  for (const m of modules) for (const f of m.resolves) owners.set(f, [...(owners.get(f) ?? []), m.id]);
  const closed = new Set<string>();
  for (const [f, ms] of owners) if (ms.every((id) => statuses.get(id)?.state === 'done')) closed.add(f);
  return { owners, closed };
}

export function render(modules: Module[], result: ReturnType<typeof applyTrailers>, findings: string[] = []): string {
  const { statuses, unknown } = result;
  const doneAll = modules.filter((m) => statuses.get(m.id)!.state === 'done').length;
  const { owners, closed } = closedFindings(modules, statuses);
  const unassigned = findings.filter((f) => !owners.has(f));
  const assigned = owners.size;

  const out: string[] = [];
  out.push('# Gezalink dec-8 remediation: status');
  out.push('');
  out.push('<!-- GENERATED by scripts/dec8-status.ts — do not edit by hand. -->');
  out.push('<!-- Mark progress with commit trailers (see the bottom of this file), then run `pnpm dec8:status`. -->');
  out.push('');
  out.push('Plan: [REMEDIATION_PLAN.md](REMEDIATION_PLAN.md) · findings: [AUDIT_REPORT.md](AUDIT_REPORT.md) · prompts: [prompt.md](prompt.md)');
  out.push('');
  out.push(`**Modules:** \`${bar(doneAll, modules.length, 30)}\` ${doneAll}/${modules.length} (${pct(doneAll, modules.length)})`);
  out.push('');
  out.push(`**Findings closed:** \`${bar(closed.size, assigned, 30)}\` ${closed.size}/${assigned} assigned to a module (${pct(closed.size, assigned)})` +
    (unassigned.length ? `. Not in any module: ${unassigned.map((u) => `\`${u}\``).join(', ')}.` : '.'));
  out.push('');

  const waves = [...new Set(modules.map((m) => m.wave))].sort((a, b) => a - b);
  out.push('| Wave | Progress | Modules done |');
  out.push('|---|---|---|');
  for (const w of waves) {
    const ms = modules.filter((m) => m.wave === w);
    const d = ms.filter((m) => statuses.get(m.id)!.state === 'done').length;
    out.push(`| ${WAVES[w] ?? `Wave ${w}`} | \`${bar(d, ms.length, 10)}\` ${pct(d, ms.length)} | ${d}/${ms.length} |`);
  }
  out.push('');

  for (const w of waves) {
    out.push(`## ${WAVES[w] ?? `Wave ${w}`}`);
    out.push('');
    out.push('| Module | Title | Status | Depends on | Resolves | Updated | Commits | Prompt |');
    out.push('|---|---|---|---|---|---|---|---|');
    for (const m of modules.filter((x) => x.wave === w)) {
      const st = statuses.get(m.id)!;
      const waiting = m.dependsOn.filter((d) => statuses.get(d)?.state !== 'done');
      const deps = m.dependsOn.length ? m.dependsOn.map((d) => (statuses.get(d)?.state === 'done' ? `${d} ✅` : d)).join(', ') : 'none';
      const status = st.state === 'not_started' && waiting.length ? `${ICON.not_started} (waits for ${waiting.join(', ')})` : ICON[st.state];
      const commits = st.commits.length ? st.commits.map((c) => `\`${c}\``).join(' ') : '';
      const prompt = m.prompt ? `[file](modules/${m.prompt})` : '';
      out.push(`| ${m.id} | ${m.title} | ${status} | ${deps} | ${m.resolves.join(', ')} | ${st.updated ?? ''} | ${commits} | ${prompt} |`);
    }
    out.push('');
  }

  if (unknown.length) {
    out.push('## Unknown module ids in commit trailers');
    out.push('');
    out.push(`These trailers name a module that has no heading in the plan: ${unknown.map((u) => `\`${u}\``).join(', ')}.`);
    out.push('');
  }

  out.push('## How to update');
  out.push('');
  out.push('Add trailers as the last lines of the commit message, then run `pnpm dec8:status` and commit the regenerated file:');
  out.push('');
  out.push('```text');
  out.push('fix(auth): M1 rate limits match the real Better Auth endpoints');
  out.push('');
  out.push('Module-Done: M1');
  out.push('```');
  out.push('');
  out.push('`Module: <id>` = started · `Module-Done: <id>` = implemented · `Module-Blocked: <id>` = blocked (reason in the body) · `Module-Reopen: <id>` = reopened. Several ids can be comma-separated.');
  out.push('');
  return out.join('\n');
}

function readCommits(): Commit[] {
  let raw = '';
  try {
    raw = execFileSync(
      'git',
      ['log', '--reverse', '--date=short', '--format=%h%x1f%ad%x1f%B%x1e', '-E', '--grep=^(Module|Module-Done|Module-Blocked|Module-Reopen):', '-i'],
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
  const promptFiles = existsSync(join(DIR, 'modules')) ? readdirSync(join(DIR, 'modules')).filter((f) => /^module_\d+_.*\.md$/.test(f)) : [];
  const modules = parsePlan(readFileSync(join(DIR, 'REMEDIATION_PLAN.md'), 'utf8'), promptFiles);
  const findings = parseFindings(readFileSync(join(DIR, 'AUDIT_REPORT.md'), 'utf8'));
  const md = render(modules, applyTrailers(modules, readCommits()), findings);
  const check = process.argv.includes('--check');
  const current = existsSync(OUT) ? readFileSync(OUT, 'utf8') : '';
  if (check) {
    if (current !== md) {
      console.error('docs/dec_8/STATUS.md is stale. Run `pnpm dec8:status`.');
      process.exit(1);
    }
    console.log('STATUS.md is up to date.');
    return;
  }
  if (current !== md) writeFileSync(OUT, md);
  console.log(current === md ? 'STATUS.md unchanged.' : 'STATUS.md updated.');
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) main();
