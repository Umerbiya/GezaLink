-- v2 S2.1 — SQL dependency analysis. Driven by infra/scripts/v2-sql-dependencies.sh; read that header first.
--
-- stdin of the psql session is: BEGIN, the temp tables `verdicts` and `rowcounts` (filled by the .sh through
-- \copy ... from stdin), this file, then ROLLBACK. Apart from TEMP tables everything here is a SELECT on the
-- catalogs (read-only mode is not usable: Postgres refuses CREATE TEMP TABLE in one). The output is Markdown on stdout.
--
-- Method, per the plan: for every table whose verdict is `drop`, find what depends on it two ways
--   (a) pg_depend:   views (pg_rewrite), foreign keys, triggers, policies, SQL-function bodies and the
--                    table's row type in function signatures;
--   (b) text search: a word-boundary match of the table name in pg_get_functiondef() of every function
--                    (plpgsql bodies are opaque to pg_depend, which is why (b) exists);
-- plus the function call graph, the dropped-column readers and the v1-only status literals, because a
-- kept function can still be broken by a dropped function or column without naming any archived table.

\set ON_ERROR_STOP on
\pset format unaligned
\pset tuples_only on
\pset footer off

create temp table md (seq serial primary key, line text);
create function pg_temp.add(t text) returns void language sql as $$ insert into md (line) values (t) $$;

-- glob (`*`) match with `_` treated literally
create function pg_temp.glob(txt text, pat text) returns boolean language sql immutable as
$$ select txt like replace(replace(pat, '_', E'\\_'), '*', '%') escape E'\\' $$;

create function pg_temp.verdict(k text, n text)
returns table (verdict text, "when" text, reason text, ord int) language sql stable as
$$ select v.verdict, v."when", v.reason, v.ord from verdicts v
    where v.kind = k and pg_temp.glob(n, v.name) order by v.ord limit 1 $$;

create function pg_temp.cut(t text, n int) returns text language sql immutable as
$$ select case when length(t) > n then left(t, n - 1) || '…' else t end $$;

-- ---------------------------------------------------------------------------------------------------
-- 1. tables
-- ---------------------------------------------------------------------------------------------------
create temp table t_all as
select c.oid, c.relname as tbl, c.reltype, c.relrowsecurity as rls,
       coalesce(v.verdict, 'UNDECIDED') as verdict, v."when", v.reason, v.ord is not null as decided
  from pg_class c
  left join lateral pg_temp.verdict('table', c.relname) v on true
 where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p');

-- the tables whose dependents we chase: everything that leaves `public`
create temp table t_scan as select * from t_all where verdict = 'drop';

-- ---------------------------------------------------------------------------------------------------
-- 2. functions: text refs, pg_depend refs, call graph
-- ---------------------------------------------------------------------------------------------------
create temp table fn as
select p.oid, p.proname as name, pg_get_function_identity_arguments(p.oid) as args,
       pg_get_functiondef(p.oid) as def, p.prosecdef, p.prorettype = 'trigger'::regtype as is_trigger_fn,
       p.prorettype::regtype::text as ret, p.proargtypes, p.prorettype,
       coalesce(v.verdict, 'UNDECIDED') as verdict, v."when", v.reason, v.ord, v.ord is not null as decided
  from pg_proc p
  left join lateral pg_temp.verdict('fn', p.proname) v on true
 where p.pronamespace = 'public'::regnamespace and p.prokind = 'f';

create temp table fn_tab as   -- (function, scanned table, how it was found)
select f.oid as fn_oid, t.oid as tab_oid, t.tbl,
       (f.def ~ ('\m' || t.tbl || '\M')) as by_text,
       exists (select 1 from pg_depend d
                where d.classid = 'pg_proc'::regclass and d.objid = f.oid
                  and d.refobjid in (t.oid, t.reltype)) as by_depend
  from fn f cross join t_scan t
 where f.def ~ ('\m' || t.tbl || '\M')
    or exists (select 1 from pg_depend d where d.classid = 'pg_proc'::regclass and d.objid = f.oid
                  and d.refobjid in (t.oid, t.reltype));

create temp table fn_call as   -- (caller, callee)
select distinct f.oid as caller, g.oid as callee
  from fn f join fn g on g.oid <> f.oid and f.def ~ ('\m' || g.name || '\s*\(');

-- dropped-column readers
create temp table col_drop as
select a.attrelid, c.relname as tbl, a.attname as col, v.verdict, v."when", v.reason
  from pg_attribute a
  join pg_class c on c.oid = a.attrelid and c.relnamespace = 'public'::regnamespace
  join lateral pg_temp.verdict('column', c.relname || '.' || a.attname) v on true
 where a.attnum > 0 and not a.attisdropped and v.verdict = 'drop';

create temp table fn_col as
select f.oid as fn_oid, string_agg(distinct cd.tbl || '.' || cd.col, ', ' order by cd.tbl || '.' || cd.col) as cols
  from fn f join col_drop cd on f.def ~ ('\m' || cd.col || '\M')
 group by f.oid;

-- v1-only ListingStatus values (the v2 enum drops them: spec listing-lifecycle §1)
create temp table fn_status as
select f.oid as fn_oid,
       (select string_agg(distinct m[1], ', ' order by m[1])
          from regexp_matches(f.def, '''(pending_verification|closed|unavailable|sold_outside_platform|rented_outside_platform|temporarily_closed|reserved)''', 'g') as m) as lits
  from fn f;
delete from fn_status where lits is null;

-- ---------------------------------------------------------------------------------------------------
-- 3. views, policies, triggers, foreign keys, types
-- ---------------------------------------------------------------------------------------------------
create temp table vw as
select c.oid, c.relname as name, pg_get_viewdef(c.oid, true) as def, c.relkind,
       coalesce(v.verdict, 'UNDECIDED') as verdict, v."when", v.reason, v.ord is not null as decided
  from pg_class c
  left join lateral pg_temp.verdict('view', c.relname) v on true
 where c.relnamespace = 'public'::regnamespace and c.relkind in ('v', 'm');

create temp table vw_dep as    -- (view, what it reads), through the rewrite rule
select distinct r.ev_class as view_oid, d.refobjid as ref_oid, d.refclassid::regclass::text as ref_class
  from pg_rewrite r join pg_depend d on d.objid = r.oid and d.classid = 'pg_rewrite'::regclass
 where d.refobjid <> r.ev_class and d.refclassid in ('pg_class'::regclass, 'pg_proc'::regclass)
   and r.ev_class in (select oid from vw);

create temp table pol as
select p.oid, c.oid as tab_oid, c.relname as tbl, p.polname as name, p.polcmd,
       coalesce(pg_get_expr(p.polqual, p.polrelid), '') || ' ' || coalesce(pg_get_expr(p.polwithcheck, p.polrelid), '') as expr,
       coalesce(v.verdict, case when s.oid is not null then 'drop' else 'UNDECIDED' end) as verdict,
       coalesce(v."when", s."when") as "when",
       coalesce(v.reason, case when s.oid is not null then 'goes with its table' end) as reason,
       (v.ord is not null or s.oid is not null) as decided
  from pg_policy p join pg_class c on c.oid = p.polrelid and c.relnamespace = 'public'::regnamespace
  left join t_scan s on s.oid = c.oid
  left join lateral pg_temp.verdict('policy', c.relname || '.' || p.polname) v on true;

create temp table trg as
select t.oid, t.tgname as name, c.oid as tab_oid, n.nspname as sch, c.relname as tbl, p.oid as fn_oid, p.proname as fn_name,
       case when n.nspname = 'public' then c.relname else n.nspname || '.' || c.relname end || '.' || t.tgname as key,
       coalesce(v.verdict, case when s.oid is not null then 'drop' else 'UNDECIDED' end) as verdict,
       coalesce(v."when", s."when") as "when",
       coalesce(v.reason, case when s.oid is not null then 'goes with its table' end) as reason,
       (v.ord is not null or s.oid is not null) as decided,
       s.oid is not null as on_scanned
  from pg_trigger t
  join pg_class c on c.oid = t.tgrelid
  join pg_namespace n on n.oid = c.relnamespace
  join pg_proc p on p.oid = t.tgfoid
  left join t_scan s on s.oid = c.oid
  left join lateral pg_temp.verdict('trigger', case when n.nspname = 'public' then c.relname else n.nspname || '.' || c.relname end || '.' || t.tgname) v on true
 where not t.tgisinternal and (n.nspname = 'public' or p.pronamespace = 'public'::regnamespace);

create temp table fk as   -- foreign keys that leave a kept table for a table going away
select k.oid, c.relname as tbl, k.conname as name, f.relname as ref_tbl, k.conrelid,
       c.relname || '.' || k.conname as key,
       coalesce(v.verdict, 'UNDECIDED') as verdict, v."when", v.reason, v.ord is not null as decided
  from pg_constraint k
  join pg_class c on c.oid = k.conrelid and c.relnamespace = 'public'::regnamespace
  join pg_class f on f.oid = k.confrelid
  join t_scan s on s.oid = f.oid
  left join lateral pg_temp.verdict('constraint', c.relname || '.' || k.conname) v on true
 where k.contype = 'f' and not exists (select 1 from t_scan x where x.oid = c.oid);

create temp table col_use as   -- enum usage: columns of scanned tables vs of the rest, and function signatures
select t.oid, t.typname as name,
       count(distinct a.attrelid) filter (where s.oid is not null) as cols_scanned,
       count(distinct a.attrelid) filter (where s.oid is null and c.oid is not null) as cols_kept,
       (select count(*) from fn f where t.oid = any (f.proargtypes) or f.prorettype = t.oid) as in_fn_sig
  from pg_type t
  left join pg_attribute a on a.atttypid = t.oid and a.attnum > 0 and not a.attisdropped
  left join pg_class c on c.oid = a.attrelid and c.relnamespace = 'public'::regnamespace and c.relkind = 'r'
  left join t_scan s on s.oid = c.oid
 where t.typnamespace = 'public'::regnamespace and t.typtype = 'e'
 group by t.oid, t.typname;

create temp table ty as
select u.*, coalesce(v.verdict, case when u.cols_kept = 0 then 'drop' else 'keep' end) as verdict,
       coalesce(v."when", case when u.cols_kept = 0 then 'S2.2' end) as "when",
       coalesce(v.reason, case when u.cols_kept = 0 then 'only archived tables use it' else 'a kept table uses it' end) as reason
  from col_use u left join lateral pg_temp.verdict('type', u.name) v on true;

-- ---------------------------------------------------------------------------------------------------
-- 4. consistency checks (every row here is an error, and makes the script exit non-zero)
-- ---------------------------------------------------------------------------------------------------
create temp table problems (kind text, obj text, why text);

insert into problems select 'table', tbl, 'no verdict row' from t_all where not decided;
insert into problems select 'table', v.name, 'verdict row names a table that does not exist'
  from verdicts v where v.kind = 'table' and not exists (select 1 from t_all a where a.tbl = v.name);
insert into problems select 'function', name, 'no verdict row' from fn where not decided;
insert into problems select 'view', name, 'no verdict row' from vw where not decided;
insert into problems select 'policy', tbl || '.' || name, 'no verdict row' from pol where not decided;
insert into problems select 'trigger', key, 'no verdict row' from trg where not decided;
insert into problems select 'constraint', key, 'no verdict row' from fk where not decided;

-- a verdict row that matches nothing is stale (it would hide a rename)
insert into problems
select v.kind, v.name, 'verdict row matches no object (stale or misspelt)'
  from verdicts v
 where v.kind = 'fn'      and not exists (select 1 from fn x where pg_temp.glob(x.name, v.name))
    or v.kind = 'view'    and not exists (select 1 from vw x where pg_temp.glob(x.name, v.name))
    or v.kind = 'policy'  and not exists (select 1 from pol x where pg_temp.glob(x.tbl || '.' || x.name, v.name))
    or v.kind = 'trigger' and not exists (select 1 from trg x where pg_temp.glob(x.key, v.name))
    or v.kind = 'constraint' and not exists (select 1 from fk x where pg_temp.glob(x.key, v.name))
    or v.kind = 'type'    and not exists (select 1 from ty x where pg_temp.glob(x.name, v.name));
-- (a `column` row that matches nothing is not an error: it is spec drift, reported in section 8)

insert into problems
select 'verdict', v.kind || ' ' || v.name, 'unknown verdict or phase "' || v.verdict || '" / "' || coalesce(v."when", '') || '"'
  from verdicts v
 where v.verdict not in ('drop', 'rewrite', 'keep')
    or (v.verdict <> 'keep' and coalesce(v."when", '') !~ '^S[0-9]\.[0-9](, S[0-9]\.[0-9])*$' and v.kind <> 'type');

-- keep must not depend on drop
insert into problems
select 'function', a.name, 'verdict keep, but it calls ' || b.name || ' (' || b.verdict || '): make it rewrite or keep the callee'
  from fn_call c join fn a on a.oid = c.caller join fn b on b.oid = c.callee
 where a.verdict = 'keep' and b.verdict = 'drop';
insert into problems
select 'function', f.name, 'verdict keep, but its body references the dropped table ' || string_agg(t.tbl, ', ')
  from fn f join fn_tab ft on ft.fn_oid = f.oid join t_scan t on t.oid = ft.tab_oid
 where f.verdict = 'keep' group by f.name;
insert into problems
select 'function', f.name, 'verdict keep, but it reads a dropped column: ' || fc.cols
  from fn f join fn_col fc on fc.fn_oid = f.oid where f.verdict = 'keep';
insert into problems
select 'function', f.name, 'verdict keep, but it mentions v1-only listing statuses: ' || fs.lits
  from fn f join fn_status fs on fs.fn_oid = f.oid where f.verdict = 'keep';
insert into problems
select 'trigger', t.key, 'verdict keep, but its function ' || f.name || '() is ' || f.verdict
  from trg t join fn f on f.oid = t.fn_oid where t.verdict = 'keep' and f.verdict = 'drop';
insert into problems
select 'view', v.name, 'verdict keep, but it reads ' || coalesce(rc.relname, rp.proname) || ' (drop)'
  from vw v join vw_dep d on d.view_oid = v.oid
  left join pg_class rc on rc.oid = d.ref_oid and d.ref_class = 'pg_class'
  left join pg_proc rp on rp.oid = d.ref_oid and d.ref_class = 'pg_proc'
  left join t_scan ts on ts.oid = rc.oid
  left join vw rv on rv.oid = rc.oid
  left join fn rf on rf.oid = rp.oid
 where v.verdict = 'keep' and (ts.oid is not null or rv.verdict = 'drop' or rf.verdict = 'drop');
insert into problems
select 'policy', p.tbl || '.' || p.name, 'verdict keep, but its expression names the dropped table ' || t.tbl
  from pol p join t_scan t on p.expr ~ ('\m' || t.tbl || '\M') where p.verdict = 'keep' and p.tab_oid <> t.oid;
insert into problems
select 'type', t.name, 'verdict drop, but ' || t.in_fn_sig || ' function signature(s) use it: check they are dropped too'
  from ty t where t.verdict = 'drop' and t.in_fn_sig > 0
   and exists (select 1 from fn f where (t.oid = any (f.proargtypes) or f.prorettype = t.oid) and f.verdict <> 'drop');
insert into problems
select 'type', t.name, 'verdict drop, but ' || t.cols_kept || ' kept table(s) still have a column of it'
  from ty t where t.verdict = 'drop' and t.cols_kept > 0
   and not exists (select 1 from verdicts v where v.kind = 'type' and pg_temp.glob(t.name, v.name));

-- ---------------------------------------------------------------------------------------------------
-- 5. markdown
-- ---------------------------------------------------------------------------------------------------
select pg_temp.add('');
select pg_temp.add('Source: `' || current_database() || '`, ' || version() || '. ' ||
  (select count(*) from t_all) || ' tables, ' || (select count(*) from vw) || ' views, ' ||
  (select count(*) from fn) || ' functions, ' || (select count(*) from trg) || ' triggers, ' ||
  (select count(*) from pol) || ' policies in `public`. Row counts are production''s, from `infra/postgres/extracted/table-rowcounts.txt` (the replica holds schema only).');
select pg_temp.add('');

-- 5.0 problems
insert into md (line) select '## 0. Unresolved' where exists (select 1 from problems);
insert into md (line) select '' where exists (select 1 from problems);
insert into md (line) select '**The analysis is not complete: ' || count(*) || ' problem(s).** Every one must be fixed (in `infra/scripts/v2-sql-verdicts.tsv`) before the phase is done.' from problems having count(*) > 0;
insert into md (line) select '' where exists (select 1 from problems);
insert into md (line) select '| Kind | Object | Problem |' where exists (select 1 from problems);
insert into md (line) select '|---|---|---|' where exists (select 1 from problems);
insert into md (line) select '| ' || kind || ' | `' || obj || '` | ' || why || ' |' from (select * from problems order by kind, obj) p;
insert into md (line) select '' where exists (select 1 from problems);

-- 5.1 summary
select pg_temp.add('## 1. Summary');
select pg_temp.add('');
select pg_temp.add('| Object class | drop | rewrite | keep | total |');
select pg_temp.add('|---|---:|---:|---:|---:|');
insert into md (line)
select '| ' || k || ' | ' || count(*) filter (where verdict = 'drop') || ' | ' || count(*) filter (where verdict = 'rewrite')
       || ' | ' || count(*) filter (where verdict = 'keep') || ' | ' || count(*) || ' |'
  from (
    select 'tables' as k, verdict from t_all
    union all select 'views', verdict from vw
    union all select 'functions', verdict from fn
    union all select 'triggers', verdict from trg
    union all select 'policies', verdict from pol
    union all select 'foreign keys out of kept tables', verdict from fk
    union all select 'enum types', verdict from ty
    union all select 'columns (S2.3)', verdict from col_drop
  ) x group by k order by case k when 'tables' then 1 when 'views' then 2 when 'functions' then 3 when 'triggers' then 4
                                 when 'policies' then 5 when 'foreign keys out of kept tables' then 6 when 'enum types' then 7 else 8 end;
select pg_temp.add('');
select pg_temp.add('`when` is the migration that acts on the object: **S2.2** is the archive migration; **S2.3** the core-schema migration (the object is tied to a column or enum S2.3 changes); **S2.4** the kept-SQL rewrite. Phases are comma-separated when an object is rewritten more than once.');
select pg_temp.add('');

-- 5.2 tables
select pg_temp.add('## 2. Tables');
select pg_temp.add('');
select pg_temp.add('Archived tables are copied to `archive_v1` (S2.2 step 2) before they are dropped from `public`. Columns: production rows (2026-10-21), indexes, foreign keys that leave the table, foreign keys from **kept** tables into it, triggers, policies, RLS, and the grants held by roles other than the owner (`ALL` = every privilege).');
select pg_temp.add('');
select pg_temp.add('| Table | Verdict | When | Rows | Idx | FK out | FK in (kept) | Trg | Pol | RLS | Grants | Reason |');
select pg_temp.add('|---|---|---|---:|---:|---:|---:|---:|---:|:-:|---|---|');
insert into md (line)
select '| `' || t.tbl || '` | ' || t.verdict || ' | ' || coalesce(t."when", '') || ' | ' || coalesce(rc.rows::text, '?')
  || ' | ' || (select count(*) from pg_index i where i.indrelid = t.oid)
  || ' | ' || (select count(*) from pg_constraint k where k.conrelid = t.oid and k.contype = 'f')
  || ' | ' || (select count(*) from pg_constraint k where k.confrelid = t.oid and k.contype = 'f' and not exists (select 1 from t_scan s where s.oid = k.conrelid))
  || ' | ' || (select count(*) from pg_trigger g where g.tgrelid = t.oid and not g.tgisinternal)
  || ' | ' || (select count(*) from pg_policy p where p.polrelid = t.oid)
  || ' | ' || case when t.rls then 'yes' else '' end
  || ' | ' || coalesce((
       select string_agg(g.grantee_name || ':' || g.privs, ' ' order by g.grantee_name)
         from (select coalesce(nullif(r.rolname, ''), 'PUBLIC') as grantee_name,
                      case when count(distinct x.privilege_type) >= 7 then 'ALL'
                           else string_agg(distinct case x.privilege_type when 'SELECT' then 'r' when 'INSERT' then 'a' when 'UPDATE' then 'w'
                                    when 'DELETE' then 'd' when 'TRUNCATE' then 'D' when 'REFERENCES' then 'x' when 'TRIGGER' then 't' end, '') end as privs
                 from pg_class c2, aclexplode(c2.relacl) x
                 left join pg_roles r on r.oid = x.grantee
                where c2.oid = t.oid and x.grantee <> c2.relowner
                group by coalesce(nullif(r.rolname, ''), 'PUBLIC')) g), '')
  || ' | ' || coalesce(t.reason, '') || ' |'
  from t_all t left join rowcounts rc on rc.tbl = t.tbl
 order by case t.verdict when 'drop' then 0 else 1 end, t.tbl;
select pg_temp.add('');
insert into md (line) select '**Row counts missing for:** ' || string_agg('`' || t.tbl || '`', ', ') || ' (created after the extraction).'
  from t_all t where not exists (select 1 from rowcounts rc where rc.tbl = t.tbl) having count(*) > 0;
insert into md (line) select '' where exists (select 1 from t_all t where not exists (select 1 from rowcounts rc where rc.tbl = t.tbl));

select pg_temp.add('**Sequences owned by archived tables:** ' || coalesce((
  select string_agg('`' || s.relname || '`', ', ') from pg_class s join pg_depend d on d.objid = s.oid and d.classid = 'pg_class'::regclass and d.deptype in ('a', 'i')
   where s.relkind = 'S' and d.refobjid in (select oid from t_scan)), 'none') || '. Sequences owned by kept tables are untouched: ' || coalesce((
  select string_agg('`' || s.relname || '`', ', ') from pg_class s join pg_depend d on d.objid = s.oid and d.classid = 'pg_class'::regclass and d.deptype in ('a', 'i')
   where s.relkind = 'S' and s.relnamespace = 'public'::regnamespace and d.refobjid not in (select oid from t_scan)), 'none') || '.');
select pg_temp.add('');
insert into md (line)
select '**Column-level grants on archived tables:** ' || coalesce(count(*)::text, '0') || ' column(s) carry their own ACL.'
  from pg_attribute a where a.attrelid in (select oid from t_scan) and a.attacl is not null and a.attnum > 0;
select pg_temp.add('');

-- 5.3 views
select pg_temp.add('## 3. Views');
select pg_temp.add('');
select pg_temp.add('| View | Reads (pg_depend) | Verdict | When | Reason |');
select pg_temp.add('|---|---|---|---|---|');
insert into md (line)
select '| `' || v.name || '` | ' || coalesce((
         select string_agg(distinct '`' || coalesce(rc.relname, rp.proname || '()') || '`' || case when ts.oid is not null then ' ⚠' else '' end, ', ')
           from vw_dep d left join pg_class rc on rc.oid = d.ref_oid and d.ref_class = 'pg_class'
                         left join pg_proc rp on rp.oid = d.ref_oid and d.ref_class = 'pg_proc'
                         left join t_scan ts on ts.oid = rc.oid
          where d.view_oid = v.oid and (rc.relnamespace = 'public'::regnamespace or rp.pronamespace = 'public'::regnamespace)), '')
       || ' | ' || v.verdict || ' | ' || coalesce(v."when", '') || ' | ' || coalesce(v.reason, '') || ' |'
  from vw v order by v.name;
select pg_temp.add('');
select pg_temp.add('⚠ = a table that is being archived.');
select pg_temp.add('');

-- 5.4 policies
select pg_temp.add('## 4. RLS policies');
select pg_temp.add('');
select pg_temp.add('| Table.policy | Command | Verdict | When | Reason |');
select pg_temp.add('|---|---|---|---|---|');
insert into md (line)
select '| `' || p.tbl || '.' || p.name || '` | ' || case p.polcmd when 'r' then 'SELECT' when 'a' then 'INSERT' when 'w' then 'UPDATE' when 'd' then 'DELETE' else 'ALL' end
       || ' | ' || p.verdict || ' | ' || coalesce(p."when", '') || ' | ' || coalesce(p.reason, '') || ' |'
  from pol p order by p.tbl, p.name;
select pg_temp.add('');

-- 5.5 triggers
select pg_temp.add('## 5. Triggers');
select pg_temp.add('');
select pg_temp.add('A trigger on an archived table disappears with the table, but its function cannot be dropped while the trigger exists, so the DROP plan drops these explicitly (step 4) before the functions (step 5).');
select pg_temp.add('');
select pg_temp.add('| Trigger | Function | Function verdict | Verdict | When | Reason |');
select pg_temp.add('|---|---|---|---|---|---|');
insert into md (line)
select '| `' || t.key || '` | `' || t.fn_name || '()` | ' || f.verdict || ' | ' || t.verdict || ' | ' || coalesce(t."when", '') || ' | ' || coalesce(t.reason, '') || ' |'
  from trg t join fn f on f.oid = t.fn_oid
 order by t.on_scanned, t.key;
select pg_temp.add('');

-- 5.6 foreign keys
select pg_temp.add('## 6. Foreign keys from kept tables into archived tables');
select pg_temp.add('');
select pg_temp.add('These block `DROP TABLE` (there is no `CASCADE` in the plan), so each constraint is dropped first. The *column* it sits on is dropped in S2.3.');
select pg_temp.add('');
select pg_temp.add('| Constraint | References | Verdict | When | Reason |');
select pg_temp.add('|---|---|---|---|---|');
insert into md (line)
select '| `' || key || '` | `' || ref_tbl || '` | ' || verdict || ' | ' || coalesce("when", '') || ' | ' || coalesce(reason, '') || ' |' from fk order by key;
select pg_temp.add('');

-- 5.7 functions
select pg_temp.add('## 7. Functions');
select pg_temp.add('');
select pg_temp.add('Found by: **dep** = `pg_depend`, **txt** = the table name appears in `pg_get_functiondef()`. *Calls dropped* = the callee is marked `drop`; *Dropped columns* = it reads a column S2.3 removes; *v1 status* = it names a ListingStatus value the v2 enum drops. A `rewrite` function that still names an archived table is **dangling** from the moment S2.2 runs until its `when` migration (§10).');
select pg_temp.add('');
select pg_temp.add('| Function | SD | Archived tables (how) | Calls dropped | Dropped columns / v1 status | Verdict | When | Reason |');
select pg_temp.add('|---|:-:|---|---|---|---|---|---|');
insert into md (line)
select '| `' || f.name || '()` | ' || case when f.prosecdef then 'SD' else '' end
  || ' | ' || coalesce((select string_agg(ft.tbl || ' (' || case when ft.by_depend and ft.by_text then 'dep+txt' when ft.by_depend then 'dep' else 'txt' end || ')', ', ' order by ft.tbl)
                          from fn_tab ft where ft.fn_oid = f.oid), '')
  || ' | ' || coalesce((select string_agg(g.name, ', ' order by g.name) from fn_call c join fn g on g.oid = c.callee where c.caller = f.oid and g.verdict = 'drop'), '')
  || ' | ' || coalesce((select fc.cols from fn_col fc where fc.fn_oid = f.oid), '') ||
     coalesce((select ' / status ' || fs.lits from fn_status fs where fs.fn_oid = f.oid), '')
  || ' | ' || f.verdict || ' | ' || coalesce(f."when", '') || ' | ' || coalesce(f.reason, '') || ' |'
  from fn f order by case f.verdict when 'keep' then 0 when 'rewrite' then 1 else 2 end, f.name;
select pg_temp.add('');

-- 5.8 columns
select pg_temp.add('## 8. Columns dropped in S2.3, and the kept SQL that still reads them');
select pg_temp.add('');
select pg_temp.add('Scope: the column lists in `spec/data-model.md` §1 that exist on the replica. Used to size S2.3: a reader that is not dropped must be rewritten **before** its column goes.');
select pg_temp.add('');
select pg_temp.add('| Column | Read by (not dropped in S2.2) |');
select pg_temp.add('|---|---|');
insert into md (line)
select '| `' || cd.tbl || '.' || cd.col || '` | ' || coalesce(
         (select string_agg(x, ', ' order by x) from (
            select '`' || f.name || '()` (' || f.verdict || ')' as x from fn f where f.def ~ ('\m' || cd.col || '\M') and not (f.verdict = 'drop' and f."when" = 'S2.2')
            union all select '`' || v.name || '` view (' || v.verdict || ')' from vw v where v.def ~ ('\m' || cd.col || '\M') and not (v.verdict = 'drop' and v."when" = 'S2.2')
            union all select '`' || p.tbl || '.' || p.name || '` policy' from pol p where p.expr ~ ('\m' || cd.col || '\M') and p.verdict <> 'drop'
          ) y), '—') || ' |'
  from col_drop cd order by cd.tbl, cd.col;
select pg_temp.add('');
insert into md (line)
select '**Spec columns not found on the replica** (the spec lists them but the live schema has no such column): ' || string_agg('`' || v.name || '`', ', ') || '.'
  from verdicts v where v.kind = 'column' and v.name not like '%*%'
   and not exists (select 1 from col_drop x where x.tbl || '.' || x.col = v.name) having count(*) > 0;
select pg_temp.add('');

-- 5.9 types
select pg_temp.add('## 9. Enum types');
select pg_temp.add('');
select pg_temp.add('| Type | Columns in archived tables | Columns in kept tables | In function signatures | Verdict | When | Reason |');
select pg_temp.add('|---|---:|---:|---:|---|---|---|');
insert into md (line)
select '| `' || name || '` | ' || cols_scanned || ' | ' || cols_kept || ' | ' || in_fn_sig || ' | ' || verdict || ' | ' || coalesce("when", '') || ' | ' || coalesce(reason, '') || ' |'
  from ty order by case verdict when 'drop' then 0 else 1 end, name;
select pg_temp.add('');

-- 5.10 dangling
select pg_temp.add('## 10. What is broken between S2.2 and S2.3/S2.4');
select pg_temp.add('');
select pg_temp.add('Objects that stay after the S2.2 DROP plan but still name an archived table, a dropped function or a dropped column. They run (plpgsql does not check names until execution) but fail the first time they touch the missing object. S2.2 and S2.3 therefore ship in **one** production deploy (S2.6 already says "archive + core"); a replica rehearsal of S2.2 alone must expect these.');
select pg_temp.add('');
create temp table static_dangling as
select f.name as obj from fn f
 where f.verdict in ('keep', 'rewrite')
   and (exists (select 1 from fn_tab ft join t_scan s on s.oid = ft.tab_oid and s."when" = 'S2.2' where ft.fn_oid = f.oid)
     or exists (select 1 from fn_call c join fn g on g.oid = c.callee where c.caller = f.oid and g.verdict = 'drop' and g."when" = 'S2.2'));
select pg_temp.add('| Object | Still names | Fixed in |');
select pg_temp.add('|---|---|---|');
insert into md (line)
select '| `' || f.name || '()` (' || f.verdict || ') | ' ||
       concat_ws(' / ',
         (select 'tables: ' || string_agg(distinct ft.tbl, ', ') from fn_tab ft where ft.fn_oid = f.oid and exists (select 1 from t_scan s where s.oid = ft.tab_oid and s."when" = 'S2.2')),
         (select 'functions: ' || string_agg(distinct g.name || '()', ', ') from fn_call c join fn g on g.oid = c.callee where c.caller = f.oid and g.verdict = 'drop' and g."when" = 'S2.2'))
       || ' | ' || coalesce(f."when", '?') || ' |'
  from fn f
 where f.verdict in ('keep', 'rewrite')
   and (exists (select 1 from fn_tab ft join t_scan s on s.oid = ft.tab_oid and s."when" = 'S2.2' where ft.fn_oid = f.oid)
     or exists (select 1 from fn_call c join fn g on g.oid = c.callee where c.caller = f.oid and g.verdict = 'drop' and g."when" = 'S2.2'))
 order by f.name;
select pg_temp.add('');

-- ---------------------------------------------------------------------------------------------------
-- 6. the ordered DROP plan (S2.2 scope)
-- ---------------------------------------------------------------------------------------------------
-- views -> policies -> triggers -> functions -> tables (the plan's order), with the two steps the order
-- needs around it: the rewrites that must land first (a view that reads a dropped view), and the foreign
-- keys that leave kept tables (there is no CASCADE anywhere in the plan, so a missed dependency is an error).
create temp table plan (ord serial primary key, step int, label text, stmt text);

insert into plan (step, label, stmt)
select 2, 'foreign key ' || key, format('ALTER TABLE public.%I DROP CONSTRAINT %I;', tbl, name)
  from fk where verdict = 'drop' and "when" = 'S2.2' order by key;

insert into plan (step, label, stmt)
select 3, 'views', 'DROP VIEW ' || string_agg(format('public.%I', name), ', ' order by name) || ';'
  from vw where verdict = 'drop' and "when" = 'S2.2' having count(*) > 0;

insert into plan (step, label, stmt)
select 4, 'policy ' || tbl || '.' || name, format('DROP POLICY %I ON public.%I;', name, tbl)
  from pol where verdict = 'drop' and "when" = 'S2.2' order by tbl, name;

insert into plan (step, label, stmt)
select 5, 'trigger ' || key, format('DROP TRIGGER %I ON %I.%I;', name, sch, tbl)
  from trg where verdict = 'drop' and "when" = 'S2.2' order by on_scanned, key;

insert into plan (step, label, stmt)
select 6, 'functions', 'DROP FUNCTION ' || string_agg(format('public.%I(%s)', name, args), E',\n    ' order by name) || ';'
  from fn where verdict = 'drop' and "when" = 'S2.2' having count(*) > 0;

insert into plan (step, label, stmt)
select 7, 'tables', 'DROP TABLE ' || string_agg(format('public.%I', tbl), E',\n    ' order by tbl) || ';'
  from t_scan where "when" = 'S2.2' having count(*) > 0;

insert into plan (step, label, stmt)
select 8, 'types', 'DROP TYPE ' || string_agg(format('public.%I', name), E',\n    ' order by name) || ';'
  from ty where verdict = 'drop' and "when" = 'S2.2' having count(*) > 0;

select pg_temp.add('## 11. The ordered DROP plan (S2.2)');
select pg_temp.add('');
select pg_temp.add('The statements below are exactly what `v2-sql-dependencies.sh --rehearse` runs, in this order, inside a transaction it rolls back. There is no `CASCADE`: a dependency this analysis missed makes a statement fail with the object named.');
select pg_temp.add('');
select pg_temp.add('**Step 1: rewrites that must land before any drop** (their bodies are S2.2 work; the objects stay, so nothing below can drop what they read):');
select pg_temp.add('');
insert into md (line)
select '- `' || x.name || '` (' || x.kind || '): ' || coalesce(x.reason, '')
  from (select 'view' as kind, name, reason from vw where verdict = 'rewrite' and "when" like '%S2.2%'
        union all select 'function', name, reason from fn where verdict = 'rewrite' and "when" like '%S2.2%') x
 order by x.kind desc, x.name;
select pg_temp.add('');
select pg_temp.add('```sql');
select pg_temp.add('BEGIN;');
insert into md (line)
select E'\n-- step ' || p.step || ': ' || p.label || E'\n' || p.stmt
  from plan p order by p.ord;
select pg_temp.add('');
select pg_temp.add('COMMIT;');
select pg_temp.add('```');
select pg_temp.add('');

select pg_temp.add('### Dropped later, with their column or enum (S2.3 / S2.4)');
select pg_temp.add('');
select pg_temp.add('| Object | Kind | When | Reason |');
select pg_temp.add('|---|---|---|---|');
insert into md (line)
select '| `' || x.name || '` | ' || x.kind || ' | ' || x."when" || ' | ' || coalesce(x.reason, '') || ' |'
  from (select 'function' as kind, name || '()' as name, "when", reason from fn where verdict = 'drop' and "when" <> 'S2.2'
        union all select 'trigger', key, "when", reason from trg where verdict = 'drop' and "when" <> 'S2.2'
        union all select 'view', name, "when", reason from vw where verdict = 'drop' and "when" <> 'S2.2'
        union all select 'table', tbl, "when", reason from t_scan where "when" <> 'S2.2'
        union all select 'enum', name, "when", reason from ty where verdict = 'drop' and "when" <> 'S2.2') x
 order by x."when", x.kind, x.name;
select pg_temp.add('');

-- ---------------------------------------------------------------------------------------------------
-- 7. optional rehearsal: run the plan in a transaction and roll it back
-- ---------------------------------------------------------------------------------------------------
\if :rehearse
savepoint rehearsal_sp;

create temp table rehearsal (n serial, step text, ok boolean, err text);
create temp table before_counts as
select (select count(*) from pg_class where relnamespace = 'public'::regnamespace and relkind in ('r', 'p')) as tables,
       (select count(*) from pg_class where relnamespace = 'public'::regnamespace and relkind = 'v') as views,
       (select count(*) from pg_proc where pronamespace = 'public'::regnamespace and prokind = 'f') as fns;

-- the one rewrite the DROP needs by itself: mobile_listings reads listing_current_deals for deal_*.
-- (The real body is S2.2 work; here the two sub-selects become typed NULLs, which is what the compatibility
-- window needs: same columns and types, no data.)
do $$
declare
  v_price text; v_exp text; v_def text;
begin
  select format_type(atttypid, atttypmod) into v_price from pg_attribute where attrelid = 'public.mobile_listings'::regclass and attname = 'deal_price';
  select format_type(atttypid, atttypmod) into v_exp   from pg_attribute where attrelid = 'public.mobile_listings'::regclass and attname = 'deal_expires_at';
  if v_price is null then return; end if;
  v_def := pg_get_viewdef('public.mobile_listings'::regclass);
  v_def := regexp_replace(v_def, '\(+\s*SELECT d\.deal_price\s+FROM listing_current_deals d\s+WHERE \(*d\.listing_id = l\.id\)+\s+AS deal_price', 'NULL::' || v_price || ' AS deal_price');
  v_def := regexp_replace(v_def, '\(+\s*SELECT d\.deal_expires_at\s+FROM listing_current_deals d\s+WHERE \(*d\.listing_id = l\.id\)+(::timestamp with time zone)?\s+AS deal_expires_at', 'NULL::' || v_exp || ' AS deal_expires_at');
  if v_def ~ 'listing_current_deals' then
    raise exception 'rehearsal setup: the mobile_listings rewrite did not remove listing_current_deals (the view text changed shape; fix the regexes)';
  end if;
  execute 'CREATE OR REPLACE VIEW public.mobile_listings AS ' || v_def;
end $$;

do $$
declare r record; d text;
begin
  for r in select label, stmt from plan order by ord loop
    begin
      execute r.stmt;
      insert into rehearsal (step, ok) values (r.label, true);
    exception when others then
      get stacked diagnostics d = pg_exception_detail;
      insert into rehearsal (step, ok, err) values (r.label, false, sqlerrm || coalesce(' — ' || d, ''));
    end;
  end loop;
end $$;

-- what is left, and does it still name something that is gone?
create temp table gone_tables as select tbl from t_scan where "when" = 'S2.2';
create temp table gone_fns as select name from fn where verdict = 'drop' and "when" = 'S2.2';
create temp table dangling as
select f.proname as obj, 'function' as kind,
       (select string_agg(g.tbl, ', ' order by g.tbl) from gone_tables g where pg_get_functiondef(f.oid) ~ ('\m' || g.tbl || '\M')) as names_table,
       (select string_agg(g.name || '()', ', ' order by g.name) from gone_fns g where pg_get_functiondef(f.oid) ~ ('\m' || g.name || '\s*\(')) as names_fn
  from pg_proc f where f.pronamespace = 'public'::regnamespace and f.prokind = 'f';
delete from dangling where names_table is null and names_fn is null;

select coalesce(string_agg(format('| `%s` | %s | %s |', substr(step, 1, 90), case when ok then 'ok' else '**FAILED**' end, coalesce(replace(err, '|', '/'), '')), E'\n' order by n), '') as rh_rows,
       count(*) filter (where not ok) as rh_fail, count(*) as rh_total from rehearsal \gset
select (select count(*) from pg_class where relnamespace = 'public'::regnamespace and relkind in ('r', 'p')) as after_tables,
       (select count(*) from pg_class where relnamespace = 'public'::regnamespace and relkind = 'v') as after_views,
       (select count(*) from pg_proc where pronamespace = 'public'::regnamespace and prokind = 'f') as after_fns,
       (select count(*) from pg_trigger t join pg_class c on c.oid = t.tgrelid where not t.tgisinternal and c.relnamespace = 'public'::regnamespace) as after_trg,
       (select count(*) from pg_policies where schemaname = 'public') as after_pol,
       (select count(*) from before_counts) as _x,
       (select tables from before_counts) as before_tables, (select views from before_counts) as before_views, (select fns from before_counts) as before_fns \gset
select coalesce(string_agg(format('| `%s()` | %s |', obj, concat_ws('; ', 'table: ' || names_table, 'function: ' || names_fn)), E'\n' order by obj), '') as rh_dangling,
       count(*) as rh_dangling_n,
       (select count(*) from (select obj from dangling except select obj from static_dangling) a) as rh_only_live,
       (select count(*) from (select obj from static_dangling except select obj from dangling) b) as rh_only_static from dangling \gset
rollback to savepoint rehearsal_sp;
\endif

\if :rehearse
select pg_temp.add('## 12. Rehearsal');
select pg_temp.add('');
select pg_temp.add('Run on `' || current_database() || '` inside `BEGIN … ROLLBACK`; each statement ran in its own subtransaction, so every failure is listed, not just the first.');
select pg_temp.add('');
select pg_temp.add('| Plan step | Result | Error |');
select pg_temp.add('|---|---|---|');
select pg_temp.add(:'rh_rows');
select pg_temp.add('');
select pg_temp.add('**' || :rh_total || ' statements, ' || :rh_fail || ' failed.**' ||
  case when :rh_fail = 0 then ' Inside the transaction, tables went ' || :before_tables || ' → ' || :after_tables ||
       ', views ' || :before_views || ' → ' || :after_views || ', functions ' || :before_fns || ' → ' || :after_fns ||
       ', and the public schema then held ' || :after_trg || ' triggers and ' || :after_pol || ' policies. The transaction was rolled back; the replica is unchanged.'
       else ' The transaction was rolled back; the replica is unchanged.' end);
select pg_temp.add('');
select pg_temp.add('**Objects that still name something the plan removed (' || :rh_dangling_n || '):** these are §10 seen from the live catalog after the plan. ' ||
  case when :rh_only_live = 0 and :rh_only_static = 0 then 'The two lists agree exactly.'
       else '**THE TWO LISTS DISAGREE** (' || :rh_only_live || ' only in the live scan, ' || :rh_only_static || ' only in §10): the static analysis is wrong.' end);
select pg_temp.add('');
select pg_temp.add('| Object | Still names |');
select pg_temp.add('|---|---|');
select pg_temp.add(:'rh_dangling');
select pg_temp.add('');
\endif

-- ---------------------------------------------------------------------------------------------------
-- output
-- ---------------------------------------------------------------------------------------------------
select line from md order by seq;
select 'PROBLEMS=' || count(*) from problems \g /dev/stderr
