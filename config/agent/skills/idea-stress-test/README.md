# Idea Stress-Test

An agent skill that pressure-tests a **new idea or project direction** through an adversarial critique loop — *before* you record it or start building. It does the one thing a plain "devil's advocate" prompt can't: it **filters** the criticism, so you're neither flattered into a bad decision nor buried under paranoid noise.

## How it works

```
You float an idea
  -> a Critic assumes it will fail and attacks it across 8 angles
  -> the Assistant FILTERS objections into: real-risk / over-worry / your-call
  -> you answer targeted questions
  -> re-judge; loop the critic if needed
  -> until the idea is mature -> record it, or build it
```

The middle **filter layer** is the whole point. Off-the-shelf devil's-advocate prompts just dump every objection on you. Here the assistant sorts the critic's hits into:

- **Real risk** — a load-bearing assumption, high probability × impact, a one-way door, specific to *your* situation.
- **Over-worry** — low probability / reversible / premature / not at your scale yet — flagged *with the reason*, so you can override.
- **Your-call** — depends on your intent, risk tolerance, or priorities.

It also scales intensity to stakes (a 20-minute reversible experiment doesn't get a three-round gauntlet), and caps the loop so it can't spin forever.

## Requirements

**A critic.** The loop needs an adversary. In order of preference:

1. **A strong-reasoning critic subagent** (best). If your platform can spawn a sub-task / consultant agent on a frontier model, the skill delegates the critique to it — a separate context criticizes harder and cleaner. **In OpenCode (with OhMyOpenCode), use the `oracle` agent** as the critic (optionally grounded by `explore` + `librarian`); in Claude Code, spawn a Task subagent on a frontier model.
2. **Inline fallback** (works everywhere). No subagent? The assistant runs the critique itself in an explicit adversarial pass, then switches back to filter. The skill already instructs this — no extra setup.

**Optional, to ground the critique:**
- Codebase search (does a similar thing already exist?)
- Web / docs research (real-world failures of similar ideas)

Both are optional; the skill degrades gracefully without them.

## Install

A standard single-file agent skill (one directory + `SKILL.md`).

- **Claude Code / Claude.ai**: drop the `idea-stress-test/` folder into your skills directory (e.g. `.claude/skills/`).
- **OpenCode**: drop it into `~/.config/opencode/skills/` (or your project's `.opencode/skills/`).

The folder name **must** match the `name` field in `SKILL.md` (`idea-stress-test`). Restart / start a new session if your tool loads skills at startup.

## Use

- **Automatic**: the skill self-invokes when you float a real new idea/direction — "I have an idea…", "thinking of building X", "is this sound?", "pressure-test this", "red team it".
- **Manual**: `/idea-stress-test`.
- For low-stakes / reversible ideas it offers a quick pass instead of the full gauntlet.

## Example

> **You:** I'm thinking of building a browser extension that auto-replies to my emails with an LLM.

It runs the critic, then shows you the **filtered** result — not the raw dump:

```
[Maturity] Early — one load-bearing assumption is unverified, and there's a one-way-door risk.

[Real risks] (severity-sorted)
1. Auto-SENDING on your behalf is a one-way door.
   - why it matters: a wrong auto-reply can't be unsent; one bad email to a client is high-impact and irreversible.
   - what you need to answer: does it send automatically, or draft and wait for your approval?
2. "The replies sound like me" is the assumption the whole value rests on.
   - why it matters: if they read as robotic, people trust your emails less — the feature backfires.
   - what you need to answer: OK with draft-only until you've validated tone on ~50 real threads?

[I think these are over-worry] (push back if you disagree)
- "It won't scale to millions of users" — you're building it for yourself; scale isn't a real constraint.
- "Gmail could change their DOM and break it" — true, but cheap to fix later; not a reason to not start.

[Targeted questions]
1. Auto-send, or draft-only?
2. OK to gate it behind manual approval until the tone is proven?
```

> **You:** Draft-only with manual approval. And good call on the tone.

```
[Maturity] Mature — it held up.
The one-way-door risk is gone (draft-only); the tone risk is now a validation step, not a blind bet.
Watch-item: confirm drafting actually saves time vs. just writing the reply yourself.
Record this, or start building?
```

Notice what the filter did: it escalated the two risks that could actually hurt you, **dismissed** the two generic objections (with reasons, so you could overrule), and asked only the questions that change the decision.

## Customize

- **Recording destination** — by default the skill records a matured idea to "the project's notes / memory file". Point this at wherever you keep project context (a `NOTES.md`, an Obsidian vault, an issue tracker, …).
- **Language** — the skill talks to you in your language; the critic prompt is in English (swap it if you prefer).
- **Attribution** — set the `author` field in `SKILL.md` frontmatter and the copyright line in `LICENSE`.

## License

MIT — see `LICENSE`. The eight-angle adversarial framing is inspired by public "devil's advocate / red team" prompt patterns; the filter-layer design (real-risk vs over-worry vs your-call) is the distinguishing piece.
