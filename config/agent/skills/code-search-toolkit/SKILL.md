---
name: code-search-toolkit
description: Tool selection and recipes for finding code and files with ripgrep, fd and ast-grep. Trigger when locating where something lives, hunting a symbol across a repository, finding every call or definition of something, rewriting a pattern across many files, or when a regex is growing brackets and indentation to describe a language construct. Also trigger before falling back to grep, find or sed.
license: MIT
metadata:
  version: "1.0"
  tags: "search ripgrep fd ast-grep structural code navigation"
---

# Code search toolkit

Three tools, one decision.

| Question | Tool | Starting point |
|---|---|---|
| Where does this text appear? | ripgrep | `rg -n 'pattern' path` |
| Which files exist, by name or extension? | fd | `fd -e go 'handler'` |
| Where does this shape of code appear? | ast-grep | `ast-grep run -p 'foo($$$)' src` |

The moment a regex needs brackets, braces, indentation or language quoting rules to describe a construct, the question is structural. Stop growing the pattern and use ast-grep.

## ripgrep

```bash
rg -n 'func \w+\(' internal/            # line numbers, scoped to a tree
rg -l 'TODO'                             # file names only
rg -c 'pattern' --stats                  # counts, plus a summary
rg -tgo -tpy 'def '                      # limit by language
rg -g '!vendor/**' -g '*.sql' 'insert'   # include and exclude globs
rg -F 'a.b[$c]'                          # fixed string, no regex
rg -P '(?<=foo)bar'                      # PCRE2 for lookarounds
rg -U -P '(?s)begin.*?end'               # multiline, across lines
rg -C 3 'pattern'                        # context lines
rg --json 'pattern' | jq -c '.data.text' # machine-readable output
```

`rg` respects `.gitignore` and skips hidden files. `-u` widens that once (skip ignores), `-uu` also shows hidden files, `-uuu` reads everything including binaries. It exits 1 when nothing matches, so `set -e` scripts need `|| true` or an explicit check.

## fd

```bash
fd 'handler'                 # names matching a pattern, anywhere below cwd
fd -e ts -e tsx              # by extension
fd -t f -t d                 # files, or directories
fd -H -I                     # hidden files, ignores disabled
fd -E node_modules -E dist   # exclude trees
fd --changed-within 2d       # recent changes
fd -x wc -l                  # run a command per result
fd -X rg -l 'TODO'           # one command with every result batched in
fd -a -d 2 'config'          # absolute paths, two levels deep
```

Use `fd` where you would have written `find` with `-name` and a pile of `-not -path` guards.

## ast-grep

```bash
ast-grep run -p 'foo($$$ARGS)' -l python src   # every call to foo
ast-grep run -p 'fmt.Errorf($$$)' --files-with-matches .   # which files, not what
ast-grep run -k function_definition -l go .    # by node kind
ast-grep run -p 'foo($A)' -l ts --json          # structured output for further processing
ast-grep run -p 'console.log($$$A)' -r 'logger.info($$$A)' -U -l ts src   # codemod
ast-grep scan -r rules/no-empty-catch.yml      # rule file
ast-grep test                                  # run rule tests
```

Metavariables: `$A` matches one node, `$$$ARGS` matches any number of them, `$$$` matches everything. Patterns are written in the target language, so they look like real code rather than regex.

Language rules: running against a directory infers language from file extensions. Running against a single file or standard input needs `-l <lang>` explicitly. The `sg` command still works but prints a deprecation warning, so spell out `ast-grep`.

## Before you trust a result

- Count first: `rg -c` or `--stats`, and compare against what you expected to find. A search that returns nothing is a claim, not a fact.
- Confirm the language and the extension set you searched actually cover the code you were asked about.
- For a codemod, run it once without `-U`, read the diff, then apply.
- If the search is meant to prove absence, say which paths and patterns you covered.

Prefer these over `grep`, `find` and `sed` whenever they are installed. Fall back without ceremony when they are not.
