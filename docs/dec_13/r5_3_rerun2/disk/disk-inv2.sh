echo "### docker system df -v : images (repo tag id created size shared unique containers)"
docker system df -v 2>/dev/null | awk '/^Images space usage/{f=1;next} /^Containers space usage/{f=0} f' | head -50
echo; echo "### dangling images: labels / history head (to attribute to a project)"
for i in 2338f630dad4 07616aebb7e7 b818c12662b7 90c8233660bb 76f682ff3a0c; do
  echo "-- $i $(docker image inspect $i --format 'created={{.Created}} size={{.Size}} wd={{.Config.WorkingDir}} cmd={{json .Config.Cmd}} labels={{json .Config.Labels}}' 2>&1 | cut -c1-330)"
done
echo; echo "### build cache: sum and top records by size (id size last-used desc)"
docker builder du --verbose 2>/dev/null | awk 'BEGIN{RS="";FS="\n"} {id="";sz="";lu="";desc="";for(i=1;i<=NF;i++){if($i~/^ID:/)id=$2;} } {print}' >/dev/null
docker builder du --verbose 2>/dev/null | awk '/^ID:/{id=$2} /^Size:/{sz=$2} /^Last used:/{lu=$3" "$4" "$5; print sz, id, lu}' | sort -hr | head -12
docker builder du 2>/dev/null | tail -4
