set -u
echo "### df"; df -h / | tail -1
echo; echo "### images: id, repo:tag, size, created, containers using it (running or stopped)"
for img in $(docker images -q --no-trunc | sort -u); do
  used=$(docker ps -a --filter "ancestor=$img" --format '{{.Names}}' | tr '\n' ',' | sed 's/,$//')
  docker image inspect "$img" --format '{{printf "%.12s" .Id}}|{{join .RepoTags ","}}|{{.Size}}|{{.Created}}' | awk -F'|' -v u="$used" '{printf "%s|%s|%.2f GB|%s|used-by:%s\n",$1,($2==""?"<none>":$2),$3/1e9,substr($4,1,10),(u==""?"NONE":u)}'
done | sort -t'|' -k3 -hr
echo; echo "### dangling"; docker images -f dangling=true --format '{{.ID}} {{.Size}} {{.CreatedSince}}'
echo; echo "### build cache (verbose, top by size)"; docker builder du --verbose 2>/dev/null | awk 'BEGIN{RS="\n\n"} {print}' | grep -E "^ID:|^Size:|^Last used:|^In use:|^Shared:" | paste - - - - - 2>/dev/null | head -60
