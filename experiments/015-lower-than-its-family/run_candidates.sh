#!/bin/sh
# Experiment 015, task B.2: runs the candidates of candidates.json that need a
# run, one after the other, for one test. Each run prints its options and its
# limit first (10 minutes a run, held by the runner). From the repo root:
#   sh experiments/015-lower-than-its-family/run_candidates.sh 4
set -u
TEST="$1"
HERE=experiments/015-lower-than-its-family
node -e '
const c = JSON.parse(require("fs").readFileSync(process.argv[1] + "/candidates.json", "utf8"));
const list = process.argv[2] === "4" ? c.candidates : [...c.test5, ...(c.test5Walled ?? [])];
for (const x of list) if (!x.read || x.letter === "all") console.log([x.name, x.edges ?? "closed", x.bed ?? "lab", x.source ?? "lab", JSON.stringify(x.switches)].join("\t"));
' "$HERE" "$TEST" | while IFS="$(printf '\t')" read -r NAME EDGES BED SOURCE SWITCHES; do
  if [ -f "$HERE/results/run-$NAME.json" ]; then echo "== $NAME: already run"; continue; fi
  echo "== $NAME"
  DATUM_015_TEST="$TEST" DATUM_015_LIMIT=10 DATUM_015_NAME="$NAME" DATUM_015_EDGES="$EDGES" DATUM_015_BED="$BED" DATUM_015_SOURCE="$SOURCE" DATUM_015_SWITCHES="$SWITCHES" \
    npx vitest run --config "$HERE/vitest.run.config.ts" 2>&1 | grep -E "experiment 015 run|time limit|reached|point |STOPPED|NOT FINITE|Error|error|FAIL" 
done
