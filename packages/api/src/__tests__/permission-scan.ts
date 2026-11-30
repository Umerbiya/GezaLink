/**
 * Source scanner behind `modules-permissions.test.ts` (v2 S0.4).
 *
 * `public-actions-permissions.test.ts` asks a regex whether the text of a function contains
 * `assertCan(`. That works for v1 actions, which authorize in their own body. A v2 action is a
 * thin wrapper that calls a service, and the service calls `assertCan`, so the question becomes
 * "does this export REACH the matrix", and a regex cannot follow a call. This reads each file with
 * the TypeScript parser and follows calls through relative imports, `import * as ns` namespaces,
 * `@Gezalink/api/modules/<m>` and each module's `index.ts` re-exports.
 *
 * What counts as reaching the matrix: a call to `assertCan`, `assertCouldAct` or `authorize*()`
 * (the throwing doors). Not `can()` or `couldAct()`: those return a boolean, so a function that
 * calls one and ignores the answer would pass. Comments and strings never count, because the
 * parser does not see them as calls.
 *
 * What counts as a stated exemption: `// permissions: n/a — <reason of at least 15 chars>`
 * anywhere in the function, or in the comment lines above it. A reason is a sentence a reviewer
 * can check, not a shrug.
 *
 * Known limit, stated so nobody trusts the scan for more than it proves: it shows an export
 * reaches an authorization call, not that the call asks about the right resource. Following a call
 * is by name, so a callee that merely happens to authorize something unrelated satisfies it.
 */
import ts from 'typescript';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';

export const SRC_ROOT = join(__dirname, '..');
export const MODULES_ROOT = join(SRC_ROOT, 'modules');

export const OPT_OUT = /\/\/\s*permissions:\s*n\/a\s*[—-]\s*(\S[^\n]{14,})/;
const AUTHORIZER = /^(?:assertCan|assertCouldAct|authorize\w*)$/;

export interface ScannedFn {
  file: string;
  name: string;
  node: ts.Node;
  /** Source of the function with its leading comments, which is where an opt-out may sit. */
  text: string;
}

interface Binding {
  from: string;
  /** `'*'` for `import * as ns`. */
  name: string;
}

interface ScannedFile {
  path: string;
  fns: Map<string, ScannedFn>;
  exported: Set<string>;
  imports: Map<string, Binding>;
  /** `export { a as b } from './x'`: exported name to its source. */
  reexports: Map<string, Binding>;
  starExports: string[];
  /** Exports the scan cannot analyze: a value, a default, a `export {}` of a non-function. */
  unanalyzable: string[];
  useServer: boolean;
}

export interface Verdict {
  /** The function (or something it calls) reaches an authorization call. */
  asserts: boolean;
  /** The function (or something it calls) states `// permissions: n/a — …`. */
  optsOut: boolean;
  /** The function itself carries an opt-out although it reaches an authorization call. */
  staleOptOut: boolean;
}

export function createScanner(modulesRoot: string = MODULES_ROOT) {
  const cache = new Map<string, ScannedFile>();

  function resolveSpecifier(spec: string, fromFile: string): string | null {
    const modMatch = /^@Gezalink\/api\/modules\/([^/]+)$/.exec(spec);
    if (modMatch) return join(modulesRoot, modMatch[1], 'index.ts');
    if (!spec.startsWith('.')) return null;
    const base = join(dirname(fromFile), spec);
    for (const candidate of [`${base}.ts`, join(base, 'index.ts'), base]) {
      if (existsSync(candidate) && statSync(candidate).isFile()) return candidate;
    }
    return null;
  }

  function isFunctionLike(node: ts.Node | undefined): node is ts.ArrowFunction | ts.FunctionExpression {
    return !!node && (ts.isArrowFunction(node) || ts.isFunctionExpression(node));
  }

  function textWithLeadingComments(sf: ts.SourceFile, node: ts.Node): string {
    return sf.text.slice(node.getFullStart(), node.getEnd());
  }

  function parse(path: string): ScannedFile {
    const hit = cache.get(path);
    if (hit) return hit;
    const sf = ts.createSourceFile(path, readFileSync(path, 'utf8'), ts.ScriptTarget.Latest, true);
    const file: ScannedFile = {
      path,
      fns: new Map(),
      exported: new Set(),
      imports: new Map(),
      reexports: new Map(),
      starExports: [],
      unanalyzable: [],
      useServer: false,
    };
    cache.set(path, file);

    const first = sf.statements[0];
    file.useServer =
      !!first && ts.isExpressionStatement(first) && ts.isStringLiteral(first.expression) && first.expression.text === 'use server';

    const isExported = (node: ts.Node) =>
      ts.canHaveModifiers(node) && !!ts.getModifiers(node)?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword);
    const isDefault = (node: ts.Node) =>
      ts.canHaveModifiers(node) && !!ts.getModifiers(node)?.some((m) => m.kind === ts.SyntaxKind.DefaultKeyword);

    for (const stmt of sf.statements) {
      if (ts.isImportDeclaration(stmt) && ts.isStringLiteral(stmt.moduleSpecifier) && stmt.importClause) {
        const from = resolveSpecifier(stmt.moduleSpecifier.text, path);
        if (!from) continue;
        const clause = stmt.importClause;
        if (clause.name) file.imports.set(clause.name.text, { from, name: 'default' });
        const nb = clause.namedBindings;
        if (nb && ts.isNamespaceImport(nb)) file.imports.set(nb.name.text, { from, name: '*' });
        if (nb && ts.isNamedImports(nb)) {
          for (const el of nb.elements) file.imports.set(el.name.text, { from, name: (el.propertyName ?? el.name).text });
        }
        continue;
      }

      if (ts.isExportDeclaration(stmt)) {
        if (stmt.isTypeOnly) continue;
        const from = stmt.moduleSpecifier && ts.isStringLiteral(stmt.moduleSpecifier) ? resolveSpecifier(stmt.moduleSpecifier.text, path) : null;
        if (!stmt.exportClause) {
          if (from) file.starExports.push(from);
          else file.unanalyzable.push('export *');
        } else if (ts.isNamedExports(stmt.exportClause)) {
          for (const el of stmt.exportClause.elements) {
            if (el.isTypeOnly) continue;
            const exportedAs = el.name.text;
            if (from) file.reexports.set(exportedAs, { from, name: (el.propertyName ?? el.name).text });
            else file.exported.add((el.propertyName ?? el.name).text); // `export { local }`, resolved below
          }
        } else {
          file.unanalyzable.push(`export * as ${stmt.exportClause.name.text}`);
        }
        continue;
      }

      if (ts.isFunctionDeclaration(stmt) && stmt.name) {
        const name = stmt.name.text;
        file.fns.set(name, { file: path, name, node: stmt, text: textWithLeadingComments(sf, stmt) });
        if (isExported(stmt)) {
          if (isDefault(stmt)) file.unanalyzable.push('export default');
          else file.exported.add(name);
        }
        continue;
      }

      if (ts.isVariableStatement(stmt)) {
        for (const decl of stmt.declarationList.declarations) {
          if (!ts.isIdentifier(decl.name)) {
            if (isExported(stmt)) file.unanalyzable.push('destructured export');
            continue;
          }
          const name = decl.name.text;
          if (isFunctionLike(decl.initializer)) {
            file.fns.set(name, { file: path, name, node: decl.initializer, text: textWithLeadingComments(sf, stmt) });
            if (isExported(stmt)) file.exported.add(name);
          } else if (isExported(stmt)) {
            file.unanalyzable.push(name);
          }
        }
        continue;
      }

      // `export default <expr>`, `export class`, `export enum`: a Server Action file has no business with them.
      if (ts.isExportAssignment(stmt)) file.unanalyzable.push('export default');
      else if ((ts.isClassDeclaration(stmt) || ts.isEnumDeclaration(stmt)) && isExported(stmt)) {
        file.unanalyzable.push(stmt.name?.text ?? 'class');
      }
    }

    // `export { local }` names that are not functions cannot be followed.
    for (const name of [...file.exported]) if (!file.fns.has(name)) {
      file.exported.delete(name);
      file.unanalyzable.push(name);
    }
    return file;
  }

  /** Resolve `name` as exported by `file`, following re-exports. */
  function resolveExport(filePath: string, name: string, seen = new Set<string>()): ScannedFn | null {
    const key = `${filePath}#${name}`;
    if (seen.has(key)) return null;
    seen.add(key);
    if (!existsSync(filePath)) return null;
    const file = parse(filePath);
    if (file.exported.has(name)) return file.fns.get(name) ?? null;
    const re = file.reexports.get(name);
    if (re) return resolveExport(re.from, re.name, seen);
    for (const star of file.starExports) {
      const found = resolveExport(star, name, seen);
      if (found) return found;
    }
    return null;
  }

  /** The names a function body calls: `f(`, `ns.f(`, `a.b.f(` (the last segment is the name). */
  function calls(fn: ScannedFn): { name: string; ns: string | null }[] {
    const out: { name: string; ns: string | null }[] = [];
    const visit = (node: ts.Node) => {
      if (ts.isCallExpression(node)) {
        const callee = node.expression;
        if (ts.isIdentifier(callee)) out.push({ name: callee.text, ns: null });
        else if (ts.isPropertyAccessExpression(callee)) {
          const ns = ts.isIdentifier(callee.expression) ? callee.expression.text : null;
          out.push({ name: callee.name.text, ns });
        }
      }
      ts.forEachChild(node, visit);
    };
    ts.forEachChild(fn.node, visit);
    return out;
  }

  function callees(fn: ScannedFn): ScannedFn[] {
    const file = parse(fn.file);
    const out: ScannedFn[] = [];
    for (const { name, ns } of calls(fn)) {
      let target: ScannedFn | null = null;
      if (ns === null) {
        const local = file.fns.get(name);
        if (local) target = local;
        else {
          const imp = file.imports.get(name);
          if (imp && imp.name !== '*') target = resolveExport(imp.from, imp.name);
        }
      } else {
        const imp = file.imports.get(ns);
        if (imp && imp.name === '*') target = resolveExport(imp.from, name);
      }
      if (target) out.push(target);
    }
    return out;
  }

  function callsAuthorizer(fn: ScannedFn): boolean {
    return calls(fn).some((c) => AUTHORIZER.test(c.name));
  }

  function reachesAuthorizer(fn: ScannedFn, seen = new Set<ScannedFn>()): boolean {
    if (seen.has(fn)) return false;
    seen.add(fn);
    return callsAuthorizer(fn) || callees(fn).some((c) => reachesAuthorizer(c, seen));
  }

  function reachesOptOut(fn: ScannedFn, seen = new Set<ScannedFn>()): boolean {
    if (seen.has(fn)) return false;
    seen.add(fn);
    return OPT_OUT.test(fn.text) || callees(fn).some((c) => reachesOptOut(c, seen));
  }

  function verdict(fn: ScannedFn): Verdict {
    const asserts = reachesAuthorizer(fn);
    return { asserts, optsOut: reachesOptOut(fn), staleOptOut: asserts && OPT_OUT.test(fn.text) };
  }

  /** Does `fn` call something that lives under `modules/<m>/`? (A handler must delegate to a service.) */
  function delegatesToModule(fn: ScannedFn): boolean {
    return callees(fn).some((c) => c.file.startsWith(modulesRoot));
  }

  /** The exported functions of a file, plus what the scan could not analyze. */
  function exportsOf(filePath: string): { fns: ScannedFn[]; unanalyzable: string[]; useServer: boolean } {
    const file = parse(filePath);
    return {
      fns: [...file.exported].map((n) => file.fns.get(n) as ScannedFn),
      // A re-export is a Server Action nobody wrote a wrapper for: the scan has no body to read.
      unanalyzable: [...file.unanalyzable, ...file.reexports.keys(), ...file.starExports.map(() => 'export *')],
      useServer: file.useServer,
    };
  }

  /** The entries of `export const <varName> = { 'key': (ctx) => …, … }`, as scannable functions. */
  function objectEntries(filePath: string, varName: string): ScannedFn[] {
    const file = parse(filePath);
    const sf = ts.createSourceFile(filePath, readFileSync(filePath, 'utf8'), ts.ScriptTarget.Latest, true);
    const out: ScannedFn[] = [];
    for (const stmt of sf.statements) {
      if (!ts.isVariableStatement(stmt)) continue;
      for (const decl of stmt.declarationList.declarations) {
        if (!ts.isIdentifier(decl.name) || decl.name.text !== varName || !decl.initializer) continue;
        const obj = ts.isObjectLiteralExpression(decl.initializer) ? decl.initializer : null;
        if (!obj) throw new Error(`${varName} in ${filePath} is not an object literal`);
        for (const prop of obj.properties) {
          if (!ts.isPropertyAssignment(prop)) throw new Error(`${varName} entry "${prop.getText(sf)}" is not a plain property`);
          const key = ts.isStringLiteral(prop.name) || ts.isIdentifier(prop.name) ? prop.name.text : prop.name.getText(sf);
          if (!isFunctionLike(prop.initializer)) throw new Error(`${varName}['${key}'] is not an inline function`);
          const fn: ScannedFn = { file: filePath, name: key, node: prop.initializer, text: textWithLeadingComments(sf, prop) };
          file.fns.set(key, fn);
          out.push(fn);
        }
      }
    }
    return out;
  }

  return { exportsOf, objectEntries, verdict, delegatesToModule, callees };
}
