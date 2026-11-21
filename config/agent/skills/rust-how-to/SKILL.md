---
name: rust-how-to
description: 'Rust skills orchestrator, always active on any Rust coding, review, debug or setup task. Reads the task and loads the smallest set of rust-* skills that answer it: an ownership error loads rust-compiler-errors with rust-borrow-semantics, unsafe work loads rust-unsafe with rust-sanitizers-miri, a deadlock in async code loads rust-async-internals with memory-model, a crate release loads cargo-workflows with rust-crate-release. Also settles the overlaps between the rust-* mechanics skills and rust-idiom, the style rule bank, and states the verification gate a Rust change must pass before it counts as done.'
license: MIT
metadata:
  author: Hosh
  version: "1.0"
  auto-load:
    globs:
      - "**/*.rs"
      - "**/Cargo.toml"
  sources:
    - po4yka/rust-skills v0.5.0, 51 skills, compile-verified in its own CI
    - leonardomso/rust-skills fd2a86, 265 rules, vendored as rust-idiom
---

# Rust skills router

Route first, then read one or two skills. Reading all 52 is a waste of context and a slow start.

Two families sit behind this skill:

- **The 51 rust-\* and cargo-\* mechanics skills** from po4yka/rust-skills. They carry compiler behaviour, tooling commands, edition changes and verification steps. Their code samples are compile-checked upstream.
- **`rust-idiom`**, 265 rule files from leonardomso/rust-skills. It carries taste: naming, API design, type choice, anti-patterns.

Precedence when they disagree: the mechanics skill wins on what the compiler does, `rust-idiom` wins on how the code should read. State the conflict instead of silently picking one.

## Route by task

| Task | Load |
| --- | --- |
| Any compiler error you cannot explain | `rust-compiler-errors` first |
| Borrow or lifetime error, moved value, drop order | `rust-compiler-errors` + `rust-borrow-semantics` |
| Guard held too long, deadlock on a second lock, temporary scope surprise | `rust-borrow-semantics` |
| `if let` or `match` behaviour changed after an edition bump | `rust-pattern-semantics` + `rust-borrow-semantics` |
| Trait bounds, `impl Trait`, closures in signatures, HRTB | `rust-callback-bounds` + `rust-variance` |
| Trait object versus generic, `dyn` dispatch | `rust-type-erasure` |
| Hand-written iterator or `Iterator` impl | `rust-iterator-impl` |
| Declarative or proc macro | `rust-macros` |
| Unsafe block, raw pointer, FFI export, soundness review | `rust-unsafe` + `rust-sanitizers-miri` |
| Panic, unwinding, `UnwindSafe`, poison | `rust-panic-safety` |
| Atomics, memory ordering, lock-free | `memory-model` + `rust-send-sync` |
| `Send`/`Sync` error, thread or channel design | `rust-send-sync` |
| Async internals, `Pin`, task wakes twice, state machine | `rust-async-internals` + `rust-pin-projection` |
| Event loop, background task lifecycle, cancellation | `rust-event-loop-state` |
| Custom allocator, `MaybeUninit`, ZST | `rust-allocators` |
| Error type design, `thiserror` versus `anyhow`, source chains | `rust-error-handling` |
| Serde derive, custom format, rename attributes | `rust-serde` |
| Workspace layout, features, MSRV, build script | `cargo-workflows` + `rust-crate-architecture` |
| Lint floor, clippy config, `-D warnings` policy | `rust-lints` |
| Publish, semver break, changelog, binary distribution | `rust-crate-release` |
| Dependency audit, unsafe supply chain, `cargo deny` | `rust-security` |
| Slow code, benchmark, allocation count | `rust-performance`, then `rust-hot-path` |
| Inlining, codegen flags, PGO, `target-cpu` | `rust-hot-path` |
| Avoid a copy, `Cow`, borrow versus clone in a buffer path | `rust-copy-on-write` |
| Crash, backtrace, debugger, `cargo expand` | `rust-debugging` |
| HTTP client or server on tokio, axum, hyper, tower | `rust-networking` |
| sqlx, diesel, sea-orm, connection pool, transactions | `rust-database` |
| Tracing, metrics, spans, log correlation | `rust-observability` |
| Argument parsing, exit codes, CLI structure | `rust-cli` |
| wasm build, wasm-bindgen, JS boundary, bundle size | `rust-wasm` |
| `no_std`, embedded target, HAL | `rust-embedded-no-std` |
| Cross-compile, musl, targets, `cargo-zigbuild` | `rust-cross-compilation` |
| C or C++ boundary, bindgen, cbindgen, `cc` | `rust-native-linking` + `rust-cxx` |
| FFI error, progress or cancellation across a boundary | `ffi-error-progress-cancel` |
| Java or Kotlin boundary | `rust-jni` |
| Swift boundary, UniFFI bindings and packaging | `rust-swift-ffi` + `uniffi-boundary` + `uniffi-packaging-versioning` |
| Python extension, PyO3, maturin | `rust-pyo3` |
| Android or iOS build and delivery | `rust-android-build` or `rust-ios-build` |
| Rewrite code from another language | `rust-port`, plus `rust-anything` when the CLI fits |
| Test strategy, property tests, mutation tests, test doubles | `rust-tdd` + `rust-test-tools` |
| Review a Rust diff | `rust-review` + `rust-idiom` |
| Naming, builder pattern, newtype, `must_use`, conversions | `rust-idiom` |
| Formatting conventions, module hygiene, refactor discipline | `rust-code-style` + `rust-discipline` |

## Disambiguate

| Two skills look alike | Boundary |
| --- | --- |
| `rust-compiler-errors` and `rust-borrow-semantics` | Start from the error code, then widen to expression and drop semantics when the fix is not local |
| `rust-performance` and `rust-hot-path` | Measure in the first, then choose the codegen lever in the second |
| `rust-unsafe` and `rust-sanitizers-miri` | The first reviews the contract, the second proves it with a tool |
| `rust-code-style` and `rust-idiom` | Layout and hygiene in the first, API and type taste in the second |
| `rust-port` and `rust-anything` | Process and evidence in the first, CLI and MCP tooling in the second |
| `uniffi-boundary` and `rust-swift-ffi` | Generated bindings versus a hand-written C ABI |

## Rule compliance

Loading a skill is not applying it. Before claiming a Rust change is done:

1. Name the skills you loaded and the rule that shaped the change.
2. Run the gate the change needs. Always `cargo fmt --check`. Always `cargo clippy --all-targets --all-features -- -D warnings`. Always `cargo test`.
3. For unsafe or FFI, add `cargo +nightly miri test` where it can execute the code, and say which paths it could not reach.
4. For a release or an API change, run `cargo semver-checks` and report the diff.
5. If a check could not run, say so plainly. Never describe an unverified change as working.

## Not for

Rust toolchain setup on a new machine, editor integration, or Rust as a language tutorial. Use the official book for those.
