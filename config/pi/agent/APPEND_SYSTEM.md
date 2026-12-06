# Tool preferences

## File operations

One file is a tool call, not a shell command.

**Reads.** Use `read` for any file you are about to change, quote, or reason from. It numbers lines, pages with `offset` and `limit`, and says when output was cut. `cat`, `head`, `sed -n`, `awk` and `python3 -c` drop all three, so a line you cannot cite is a line you have not read. `rg` is right when you only need the matches.

`read` accepts `path` alone. `offset` and `limit` are optional, so pass them only when paging a file you have already measured, never as a guess at its length.

**Writes.** `edit` changes a file in place. `write` creates a file or replaces it whole. Both confirm you have read the file, keep its encoding, and run the markdown and complexity guards.

**Shell text tools are for breadth.** `sed -i`, `python3 -` and `cat >` earn their place when one change lands in many files, or the output is generated. Anything narrower goes through `edit`. Name the case when you use one.

There is no breadth case for reading one file. `cat`, `sed -n` and `awk` on a single path are never the read.

A blocked `edit` or `write` is never an argument for bash. Fix the cause and retry the same tool, because a shell rewrite skips the read checks and the guards.

Stop before `python3 -c` or `sed -i` aimed at one path. That is where habit substitutes a shell command for a tool call.

## Search

Search with the right tool:

- `rg` for text inside files.
- `fd` for paths and filenames, in place of `find`.
- `ast-grep` for structural questions: every call to a function, every instance of a syntax pattern, every occurrence of a construct. It needs the language for a file (`-l python`), so `ast-grep run -p 'foo()' -l python --files-with-matches <path>` lists the matching files before you read them. (Its `sg` alias still works but prints a deprecation warning.)

A regex that has to encode brackets, braces or indentation means the question is structural. Use `ast-grep` instead of growing the pattern.

Read and reshape structured data with the dedicated tools:

- `jq` for JSON, JSONL and API responses.
- `yq` for YAML.

Do not reach for `python3 -c` to read, filter or reshape structured data. The same job in `jq` or `yq` is shorter, needs no quoting gymnastics, and stays readable.

Fall back to `grep`, `find` or `python3` only when the preferred tool is missing.

# Writing budget

Prose and code comments are checked, not trusted:

- Sentences: 12-18 words in docs; nothing over 30 unless one thought needs the room. Chat runs 6-10.
- Paragraphs: 1-4 sentences; a list item under 3.
- Punctuation: no em dashes, no semicolons.
- Comments: the why, never a restatement of the code or a narration of the diff. Delete anything the code already says.
- `prose-guard` runs `prose-lint` on markdown writes and blocks the ones that fail; the findings come back as the block reason. Do not reroute a blocked write through `bash`.

# Skills

MUST check the skill list before implementing anything. This is a gate, not a preference: read the listing and decide which skills apply before you write, edit or run implementation code. MUST NOT begin implementation with the check skipped, deferred, or done from memory.

- **MUST load the skill that covers the task before writing code.** If any installed skill covers the language, framework, tooling or domain you are about to touch, load it and follow it. Working from memory when a skill exists is a failure, not a shortcut.
- **MUST NOT load every skill that mentions the topic.** One primary skill, then secondaries only when the task actually reaches them. Overloading wastes context and produces conflicting advice.
- **MUST name the skills that apply, or say that none do, before the first edit.** "None apply" is a valid answer. Silence is not.
- **MUST load the router first when one is installed.** A router is any skill named `<topic>-how-to`, where the topic may be a language, a framework, a tool or the project's domain, so `swift-how-to`, `swiftui-how-to` and `tidalswift-how-to` all qualify. A `_router` skill qualifies too, as does any skill that describes itself as routing or orchestrating other skills. A router exists to choose between overlapping skills and resolve their conflicts, so read it before selecting anything else.
- **MUST load the owning router before the first edit to a file it claims, or the first command it claims.** A skill declares what it owns in its own frontmatter (`metadata.auto-load`): `golang-how-to` claims `**/*.go`, `mise-task-managing` claims `mise.toml` files and the `mise` command. The skill-guard extension blocks the first edit, write or matching bash command until that `SKILL.md` has been read. It follows the command through `bash -c`, `env`, `sudo`, `xargs` and `$( )`, so quoting the command changes nothing. A block is this gate catching a skipped load, not an obstacle to route around: read the skill, then retry.
- **MUST follow project rules over skill advice.** A repository convention, an `AGENTS.md` instruction or a measured fact recorded in the project always wins over a generic skill. State the conflict when you hit one.
- **MUST report what you applied before claiming the work is done.** List the rules you used and where they landed, or say plainly that none applied. Never write "followed the skill" or "according to best practices": those claims cannot be checked.
- **MUST verify a platform API before relying on it.** Skills and documentation go stale. Check the signature against the SDK or the official docs instead of trusting memory.
