---
name: structured-data-cli
description: Parse, filter and reshape JSON, JSONL and YAML with jq and yq instead of python3, sed or awk. Trigger when reading an API response, querying a config file, editing Kubernetes manifests or CI workflows, converting between JSON and YAML, slicing logs in JSONL, or when tempted to write a python3 -c one-liner to pick a field out of structured data.
license: MIT
metadata:
  version: "1.0"
  tags: "jq yq json jsonl yaml structured-data cli"
---

# Structured data on the command line

JSON, JSONL and YAML are data, not text. Parse them with a parser: `jq` for JSON, `yq` for YAML. Reach for `python3 -c`, `sed` and `awk` only when neither is installed.

`jq` here is a jq-compatible build with extra YAML flags, and `yq` is the Go one (mikefarah), not the Python tool of the same name. Both come from mise, so the exact build depends on the active path; the recipes below were run against the local ones.

## jq

```bash
jq '.' file.json                      # pretty print
jq -r '.items[].name' file.json       # raw strings, no quotes
jq -c 'select(.level == "error")' app.jsonl   # compact output, one per line
jq -s 'add | length' file1.json file2.json   # slurp several files into one array
jq --arg env prod --argjson n 3 '.[$env] | .[$n]' file.json
jq -e '.deploy.enabled == true' file.json     # exit code answers a question
jq '[.items[] | select(.size > 1000)] | sort_by(.size) | reverse' file.json
jq 'to_entries | map(select(.value.team == "infra")) | from_entries' file.json
jq '[paths(scalars)] | length' file.json       # count leaves
jq '.. | .image? // empty' deploy.json         # recursive descent, null-safe
```

Useful habits: `-r` for values you will paste into a shell, `-c` for anything line-oriented, `-e` when the answer is a yes or no, and `//` for defaults (`(.replicas // 1)`).

This build also reads and writes YAML directly, which is handy for a quick conversion:

```bash
jq --yaml-input '.services | keys' compose.yaml
jq --yaml-input --yaml-output '.replicas = 3' deploy.yaml
```

## yq

```bash
yq '.services.web.image' compose.yaml       # read a path
yq -r '.metadata.name' object.yaml          # unwrap the scalar
yq -i '.spec.replicas = 3' deploy.yaml      # edit in place
yq -o=json '.' workflow.yaml                # convert YAML to JSON
yq -p=json '.items[0]' data.json            # parse JSON with yq
yq -n '{"apiVersion": "v1", "kind": "List"}'  # build a document from nothing
yq 'keys' file.yaml
yq '.spec.template.spec.containers[].name' file.yaml
yq '... comments = ""' file.yaml        # strip every comment
yq eval-all '. as $item ireduce ({}; . * $item)' a.yaml b.yaml   # deep merge
```

Quoting matters: wrap the expression in single quotes, and use double quotes inside it. `-i` writes the file, so read the expression's output first and only then add the flag. Format control is `-p` for input and `-o` for output, which the Python `yq` does not share.

## JSONL

One object per line, so do not slurp unless the file is small.

```bash
jq -c 'select(.status >= 500) | {path, ms}' access.jsonl | head -20
jq -r '[.ts, .level, .msg] | @tsv' app.jsonl > timeline.tsv
jq -c 'select(.service == "api")' app.jsonl | wc -l
tail -n 200 app.jsonl | jq -c 'select(.level == "error")'    # newest entries only
```

For a very large file, filter with `rg` first and pipe the matched lines into `jq`; `--stream` exists but is rarely worth the awkward output.

## Verification

- Show the shape before the value: `jq 'keys'` or `yq '... | type'` when a path returns nothing.
- A query that prints `null` usually means a wrong path, not empty data. Check with `jq 'paths | join(".")'`.
- Count rows in and rows out (`| wc -l`) when filtering, so a select that matches nothing is visible rather than silent.
- For in-place edits, keep a copy or rely on version control, then re-read the file to confirm the change landed.
