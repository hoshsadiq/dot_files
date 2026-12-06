---
name: apple-docs
description: Apple's own SwiftUI and platform reference docs, copied out of the installed Xcode. Grounds Swift and SwiftUI work in first-party documentation instead of recalled APIs. Use before writing or reviewing SwiftUI, UIKit, AppKit, WidgetKit or SwiftData code, or when another skill needs an Apple API checked against Apple's text.
metadata:
  auto-load:
    globs:
      - "**/*.swift"
  openclaw:
    os: ["darwin"]
    requires:
      bins: ["xcodebuild"]
---

# apple-docs

Apple's `AdditionalDocumentation` folder from inside Xcode, kept as a skill so an agent can read Apple's own words instead of recalling them. Twenty documents at the time of writing, covering SwiftUI, UIKit, AppKit, WidgetKit, SwiftData, StoreKit and Foundation Models.

The documents are generated, never committed. `extract-docs.sh` copies them out of the installed Xcode, and `mise run agents-setup` calls it when `docs/` is empty.

## Where to read

- `docs/` holds the extracted markdown, one file per topic.
- `metadata/sources.json` records which Xcode the docs came from.
- An empty `docs/` means nothing was extracted yet. Run `~/.agents/skills/apple-docs/extract-docs.sh`, or pass `--check` to see whether they are there.

## How to use

Name the documents you used before making a claim, for example `docs/SwiftUI-New-Toolbar-Features.md`. Where the docs and your memory disagree, the docs win, because they match the installed SDK. When a topic is missing from `docs/`, say so rather than filling the gap.

## Refresh

After an Xcode upgrade, run `extract-docs.sh --force` so the docs match the toolchain. `git status` should then stay clean, since none of it is tracked.

## Related

`swiftui-skills` holds the prompt bundle that puts these docs to work on SwiftUI code generation and review.
