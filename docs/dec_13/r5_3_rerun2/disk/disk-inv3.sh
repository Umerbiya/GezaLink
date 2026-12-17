d=$(docker volume inspect gezalink-prod_walarchive --format '{{.Mountpoint}}')
echo "### WAL archive $d"; echo "segments: $(ls $d | wc -l)  total: $(du -sh $d | cut -f1)"
echo "-- segments per month (by mtime)"; find $d -type f -printf '%TY-%Tm\n' | sort | uniq -c
echo "-- segments per day, last 6 days"; find $d -type f -newermt '-6 days' -printf '%TY-%Tm-%Td\n' | sort | uniq -c
echo "-- compressibility sample (gzip -c to /dev/null, read only): 6 segments spread over the archive"
n=0; for f in $(ls $d | awk 'NR%600==1'); do s=$(gzip -c "$d/$f" | wc -c); echo "$f -> $(( s / 1024 )) KiB of 16384 KiB"; done
echo "-- non-idle segments: how many compress to more than 1 MiB (real write activity)"
big=0; for f in $(ls -t $d | head -300); do s=$(gzip -1 -c "$d/$f" | wc -c); [ $s -gt 1048576 ] && big=$((big+1)); done; echo "of the newest 300 segments, over 1 MiB compressed: $big"
echo; echo "### postgres: WAL generated, archiver, base backups"
docker exec gezalink-prod-postgres-1 psql -U postgres -d gezalink -At -F' | ' -c "select 'wal_bytes_since_stats_reset', pg_size_pretty(wal_bytes), wal_records, stats_reset from pg_stat_wal" -c "select 'current_wal', pg_walfile_name(pg_current_wal_lsn())" -c "select 'in-use pg_wal dir', pg_size_pretty(sum(size)) from pg_ls_waldir()" 2>&1
echo "backup_label present? $(docker exec gezalink-prod-postgres-1 sh -c 'ls /var/lib/postgresql/data/backup_label* 2>/dev/null | wc -l')"
echo "containers named backup (any state): $(docker ps -a --format '{{.Names}}' | grep -c 'gezalink-prod.*backup')"
echo; echo "### logs and temp"
journalctl --disk-usage; echo "journald config: $(grep -hE '^(SystemMaxUse|MaxRetentionSec)' /etc/systemd/journald.conf /etc/systemd/journald.conf.d/* 2>/dev/null | tr '\n' ' ')"
echo "-- gezalink container logs (bytes)"; for c in $(docker ps -a --format '{{.Names}}' | grep '^gezalink-'); do f=$(docker inspect $c --format '{{.LogPath}}'); printf "%s %s\n" "$(stat -c %s $f 2>/dev/null || echo 0)" "$c"; done | sort -nr | head -6 | awk '{printf "%.1f MB %s\n",$1/1048576,$2}'
echo "-- docker log-opts on gezalink compose: $(grep -n -A3 'logging:' /opt/gezalink-deploy/infra/docker-compose.prod.yml 2>/dev/null | head -4 | tr '\n' ' ')"
echo "-- /opt/gezalink-deploy/.turbo subdirs"; du -sh /opt/gezalink-deploy/.turbo/* 2>/dev/null | sort -hr | head -4
echo "-- /opt/gezalink-staging"; du -sh /opt/gezalink-staging 2>/dev/null; du -sh /opt/gezalink-staging/.turbo /opt/gezalink-staging/node_modules 2>/dev/null
echo "-- apt cache / old kernels"; du -sh /var/cache/apt 2>/dev/null; ls /boot | grep -c vmlinuz
