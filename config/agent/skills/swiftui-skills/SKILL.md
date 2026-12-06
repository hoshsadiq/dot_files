---
name: swiftui-skills
description: Apple-authored SwiftUI and platform guidance extracted from Xcode. Helps AI agents write idiomatic, Apple-native SwiftUI with reduced hallucinations.
metadata:
  auto-load:
    globs:
      - "**/*.swift"
  openclaw:
    os: ["darwin"]
    requires:
      bins: ["xcodebuild"]
---

# swiftui-skills

## What this is

Prompts that enforce Apple-native patterns and reduce hallucinations for SwiftUI work. The Apple documentation they cite is extracted from the installed Xcode by the `apple-docs` skill.

## Source of truth

All factual claims and APIs must be grounded in the files under `apple-docs/docs/`. The
paths in `prompts/router.md` are written relative to this directory, so `../apple-docs/docs/`
resolves to that set.

## How to use

- If you are writing code: pick the relevant doc(s), summarize the applicable rules, then produce compile-ready Swift code.
- If you are reviewing code: list issues and improvements, referencing doc(s) used.
- If uncertain: ask at most 1 question, only if the answer changes architecture.

## Setup check

The documentation these prompts cite lives in the `apple-docs` skill, not here. If
`~/.agents/skills/apple-docs/docs/` has no `.md` files, nothing was extracted from Xcode
yet. Run:

```
~/.agents/skills/apple-docs/extract-docs.sh
```

Do not give SwiftUI guidance until those docs are available.

## Non-negotiables

- Do not invent types or APIs. If it is not in `/docs`, say so and offer a safe alternative.
- Prefer minimal, idiomatic SwiftUI and platform conventions.
- Include availability notes when APIs are new.

## Output format

1. Selected docs (filenames)
2. Plan (3 to 6 bullets)
3. Code (full files or a single cohesive snippet)
4. Why this matches Apple docs (2 to 5 bullets)
5. Pitfalls (short)
