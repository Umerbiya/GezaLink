echo "zstd: $(command -v zstd || echo none)  xz: $(command -v xz || echo none)  pigz: $(command -v pigz || echo none)"
echo "-- staging walarchive volume"; docker volume ls --format '{{.Name}}' | grep -i staging | head; du -sh /var/lib/docker/volumes/gezalink-staging_walarchive/_data 2>/dev/null; docker exec gezalink-staging-postgres-1 psql -U postgres -d gezalink -At -c "show archive_mode" -c "show archive_timeout" 2>&1
echo "-- .dockerignore in the deploy tree"; ls -la /opt/gezalink-deploy/.dockerignore 2>&1 | head -1; grep -n "turbo\|node_modules\|\.next" /opt/gezalink-deploy/.dockerignore 2>/dev/null | head
echo "-- is .turbo mounted or used by any compose service?"; grep -n "turbo" /opt/gezalink-deploy/infra/docker-compose.prod.yml /opt/gezalink-deploy/apps/portal/Dockerfile 2>/dev/null | head -5
echo "-- pg_hba replication line (prod)"; docker exec gezalink-prod-postgres-1 sh -c "grep -v '^#' /var/lib/postgresql/data/pg_hba.conf | grep -i -E 'replication|local' | head -4"
echo "-- free memory/cpu for a compress job"; nproc; free -m | sed -n 2p
echo "-- /boot kernels"; ls /boot | grep vmlinuz; echo "running $(uname -r)"
