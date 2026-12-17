#!/usr/bin/env bash
# R5.3 (owner decision, 2026-12-17): rehearse base-backup + WAL-archive recovery on an ISOLATED scratch Postgres 17.
# Everything runs in throwaway containers with `--network none` (no route to production or anywhere else) and one named volume,
# `r53walrehearsal`, which this script creates and removes. It touches nothing else.
#
# What it proves, in order:
#   1. a primary with archive_mode=on archives WAL (the same archive_command shape production uses);
#   2. pg_basebackup (-X none: the WAL comes from the archive, like production's design) takes a base backup, and pg_verifybackup passes;
#   3. point-in-time recovery to a recorded instant T1 restores the rows written before T1 and NOT the rows written after it;
#   4. recovery to the end of the archive restores everything;
#   5. recovery works from a COMPRESSED archive (gzip here; the image has no zstd), which is the retention option the proposal needs.
set -euo pipefail
V=r53walrehearsal; IMG=postgres:17; P=r53-wal-primary
say() { printf '\n== %s\n' "$*"; }
psqlp() { docker exec -u postgres "$P" psql -U postgres -v ON_ERROR_STOP=1 -Atq "$@"; }
cleanup() { docker rm -f "$P" r53-wal-restore-pitr r53-wal-restore-latest r53-wal-restore-gz >/dev/null 2>&1 || true; docker volume rm "$V" >/dev/null 2>&1 || true; }
trap cleanup EXIT
cleanup

say "image: $(docker run --rm --network none $IMG postgres --version)"
docker volume create "$V" >/dev/null
docker run --rm --network none -v "$V":/work $IMG bash -c 'mkdir -p /work/archive && chown -R postgres:postgres /work'

say "1. primary with archiving (archive_timeout=5s so the rehearsal is quick; production uses 300s)"
docker run -d --name "$P" --network none -v "$V":/work -e POSTGRES_PASSWORD=rehearsal -e PGDATA=/work/primary $IMG postgres \
  -c wal_level=replica -c archive_mode=on -c archive_timeout=5 \
  -c 'archive_command=test ! -f /work/archive/%f && cp %p /work/archive/%f' >/dev/null
for i in $(seq 1 60); do docker exec -u postgres "$P" pg_isready -q -U postgres && break; sleep 1; done
sleep 3
psqlp -c "create table t(id serial primary key, batch text not null, at timestamptz not null default clock_timestamp());
          insert into t(batch) select 'pre-backup' from generate_series(1,1000);"
echo "rows before the base backup: $(psqlp -c "select count(*) from t")"

say "2. base backup (-X none, checksummed manifest) and verification"
docker exec -u postgres "$P" pg_basebackup -U postgres -D /work/base -Fp -X none --checkpoint=fast --manifest-checksums=SHA256
psqlp -c "insert into t(batch) select 'A-after-backup' from generate_series(1,500); select pg_switch_wal();" >/dev/null
sleep 8
docker exec -u postgres "$P" pg_verifybackup --wal-directory=/work/archive /work/base

say "3. record T1, then write rows that must NOT be in a recovery to T1"
sleep 2
T1=$(psqlp -c "select to_char(clock_timestamp(), 'YYYY-MM-DD HH24:MI:SS.US+00') from (select set_config('timezone','UTC',false)) s")
sleep 3
psqlp -c "insert into t(batch) select 'B-after-T1' from generate_series(1,300); select pg_switch_wal();" >/dev/null
sleep 8
echo "T1 = $T1 (UTC)"
echo "primary: $(psqlp -c "select batch||'='||count(*) from t group by batch order by batch" | tr '\n' ' ')"
echo "archived segments: $(docker run --rm --network none -v "$V":/work $IMG bash -c 'ls /work/archive | wc -l')"

restore() { # name datadir archive_dir restore_command target_clause
  local name=$1 dir=$2 cmd=$3 target=$4
  docker run --rm --network none -v "$V":/work $IMG bash -c "
    rm -rf /work/$dir && cp -a /work/base /work/$dir && chmod 700 /work/$dir && touch /work/$dir/recovery.signal &&
    printf '%s\n' \"restore_command = '$cmd'\" $target \"recovery_target_action = 'promote'\" \"archive_mode = off\" >> /work/$dir/postgresql.auto.conf &&
    chown -R postgres:postgres /work/$dir"
  docker run -d --name "$name" --network none -v "$V":/work -e PGDATA=/work/$dir $IMG postgres >/dev/null
  for i in $(seq 1 90); do
    r=$(docker exec -u postgres "$name" psql -U postgres -Atqc "select pg_is_in_recovery()" 2>/dev/null || true)
    [ "$r" = f ] && break; sleep 1
  done
  echo "$name: in_recovery=$r  rows: $(docker exec -u postgres "$name" psql -U postgres -Atqc "select batch||'='||count(*) from t group by batch order by batch" | tr '\n' ' ')"
  docker logs "$name" 2>&1 | grep -E 'recovery stopping|last completed transaction|archive recovery complete|selected new timeline|reached consistent' | sed 's/^/    /'
}

say "4. point-in-time recovery to T1 (expect pre-backup=1000, A=500, no B)"
restore r53-wal-restore-pitr restore-pitr 'cp /work/archive/%f %p' "\"recovery_target_time = '$T1'\""

say "5. recovery to the end of the archive (expect B=300 as well)"
restore r53-wal-restore-latest restore-latest 'cp /work/archive/%f %p' ""

say "6. recovery from a gzip-COMPRESSED archive to T1 (the retention option)"
docker run --rm --network none -v "$V":/work $IMG bash -c 'mkdir -p /work/archive_gz && for f in /work/archive/*; do gzip -c "$f" > /work/archive_gz/$(basename "$f").gz; done; du -sb /work/archive /work/archive_gz'
restore r53-wal-restore-gz restore-gz 'gunzip -c /work/archive_gz/%f.gz > %p' "\"recovery_target_time = '$T1'\""
echo; echo "REHEARSAL FINISHED"
