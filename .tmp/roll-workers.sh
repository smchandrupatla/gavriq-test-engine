#!/bin/bash
# Roll the changed worker source into every worker: copy first (harmless), restart a worker only while it has no execution on it.
cd /d/smchandrupatla/gavriq-test-engine
FILES="apps/worker/src/runners/sit.ts"
mapfile -t ROWS < <(docker ps --format '{{.Names}} {{.ID}}' | grep 'test-engine-worker')
declare -A DONE
for r in "${ROWS[@]}"; do n=${r% *}; for f in $FILES; do docker cp "$f" "$n:/app/$f" >/dev/null 2>&1 || echo "copy failed $n $f"; done; done
echo "copied to ${#ROWS[@]} workers"
for round in $(seq 1 12); do
  busy=$(docker exec -i gavriq-test-engine-sit-console-db-1 psql -U sitconsole -d sitconsole -At -c "select distinct worker_id from test_engine.executions where status in ('running','preparing') and worker_id is not null" 2>/dev/null)
  left=0
  for r in "${ROWS[@]}"; do
    n=${r% *}; id=${r#* }
    [ -n "${DONE[$n]}" ] && continue
    if echo "$busy" | grep -q "worker-$id"; then left=$((left+1)); continue; fi
    docker restart "$n" >/dev/null 2>&1 && DONE[$n]=1
  done
  echo "round $round: restarted ${#DONE[@]} of ${#ROWS[@]}, $left busy"
  [ "$left" -eq 0 ] && break
  sleep 40
done
echo "done: restarted ${#DONE[@]} of ${#ROWS[@]}"
