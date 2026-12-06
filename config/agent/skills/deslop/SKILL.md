---
name: deslop
description: >-
  Edit prose so it sounds natural, specific, and human-written. Use when a draft
  feels generic, over-polished, promotional, repetitive, or model-generated, or
  when asked to humanize, deslop, or remove AI-sounding patterns. Also trigger
  when asked to review, clean up, or tighten writing that reads like it came
  from a language model, even if the user doesn't use the word "slop", including
  blog posts, documentation, marketing copy, emails, bios, and any other prose.
metadata:
  author: Hosh
  version: "1.2"
  tags: "writing editing humanize voice anti-slop deslop prose smart-brevity"
  auto-load:
    globs:
      - "**/*.md"
      - "**/*.mdx"
---

# Deslop

Make text sound like a person wrote it, not a model.

Pattern catalog: `references/patterns.md`. Read it on first use as a checklist reference.

## Stance

- Preserve the author's meaning, facts, and intended register. Never invent facts or change what the text claims.
- Fix the strongest AI tells first. Don't force personality onto prose that works fine as plain writing.
- Match the audience and medium. A technical doc stays direct. A blog post can be looser. A bio stays tight.
- Prefer concrete details, named sources, and simple syntax when the source material has them.
- If a line sounds like a press release when read aloud, rewrite it.
- Restructure freely when it helps: combine bullet lists into prose, merge redundant paragraphs, reorder for flow. The restructured version must say the same things.
- Removing AI tells is half the job. Don't leave sterile, voiceless prose in their place; that is its own tell.
- Shorter must never become thinner or more cryptic. Compression that costs meaning is a new tell.
- Em dashes are the loudest tell. Aim for zero; use a comma, a period, or a restructured sentence instead.

## Compose with Smart Brevity

Deslop fixes how prose sounds. The `smart-brevity` skill fixes how stakeholder communication is structured. Use them together when both apply.

If the text is stakeholder-facing, such as an executive or project update, a decision, an announcement, a meeting recap, a customer notice, or an incident update, load the `smart-brevity` skill and apply its structure as part of the rewrite: lead with the news, a **Why it matters:** line, prioritized supporting points, and an explicit action or next step. Deslop still owns voice and anti-slop cleanup; Smart Brevity owns information order and labels.

Order the work so they reinforce each other: structure with Smart Brevity first, then de-slop the sentences inside that structure. Treat Smart Brevity's labels and layout as intentional scaffolding, not AI tells. Do not flatten `**Why it matters:**`, `**By the numbers:**`, or `Go deeper:` into prose, and do not apply the inline-header-list pattern (`references/patterns.md` §12) or rhythm rules to them. They carry scanning value, so they survive de-slopping.

Don't force Smart Brevity onto material either skill excludes: contracts, legal or regulatory text, compliance evidence, safety procedures, medical guidance, runbooks, technical specs, and step-by-step instructions stay on deslop's normal path. So do blog posts, bios, docs, and marketing copy unless the user asks for a brief.

## Process

1. Read the full text for meaning, tone, and audience. If it's stakeholder-facing communication, load the `smart-brevity` skill now (see Compose with Smart Brevity).
2. Identify the worst offenders: inflated language, filler, robotic rhythm, promotional drift, em dash clusters, "not just X, it's Y" constructions, synonym cycling, rule-of-three abuse.
3. Rewrite in one pass, using `references/patterns.md` as a checklist, not a script. The catalog opens with severity rules and ends with a false-positive section. Not every pattern applies to every text.
4. Read the result aloud. Cut anything that still sounds like a press release or a chatbot.
5. Run the checks: the generic-sentence test on every sentence, and a count of em dashes and curly quotes. Target zero em dashes, straight quotes only, and every sentence specific to this text.

## What to fix

These are the most common tells, roughly ordered by how much damage they do:

**Significance inflation.** AI turns ordinary facts into pivotal moments. "Marking a turning point in the evolution of..." Just state what happened.

**Promotional drift.** Brochure language: nestled, vibrant, boasts, breathtaking, rich cultural heritage, commitment to excellence. Replace with plain description.

**Filler and hedging.** "It's important to note that," "has the ability to," "it could potentially possibly be argued." Cut or compress.

**Em dashes.** The single loudest punctuation tell. Models reach for them far more than humans do, often several per paragraph. Aim for zero: end the sentence, use a comma, restructure, or cut the aside. Do not substitute parentheses, which trades one tell for another. See `references/patterns.md` §11.

**Contrastive negation.** "It's not just X, it's Y" and "not only X but Y." These are fine occasionally, but AI uses them as a default intensifier. Flatten unless there's a real distinction being made.

**Synonym cycling.** The protagonist, the main character, the central figure, the hero. Just pick one and reuse it. Repetition is natural; forced variation is not.

**Rule of three.** Three-item lists aren't wrong, but when every sentence has exactly three items, it reads as generated.

**Participle padding.** Chains of -ing words that add no information: "highlighting the importance of... underscoring the significance of... reflecting the deep connection to..."

**Staccato rhythm.** Too many short declarative sentences in a row. Or the opposite: everything uniformly long and polished. Real writing has uneven rhythm.

**Grand conclusions.** "The future looks bright." "This is just the beginning." "Exciting times lie ahead." Replace with something concrete or cut entirely.

**Copula avoidance.** "Serves as," "stands as," "functions as." Just say "is."

**Communication artifacts.** "Great question!" "I hope this helps!" "Let me know if you'd like..." Residue from chat that leaked into the draft.

## What to preserve

- Technical accuracy and domain-specific terminology.
- The author's actual voice, if one exists in the draft. Don't replace one artificial voice with another.
- Useful structure. Not every list needs to become prose, and not every heading needs to go.
- Intentional repetition that serves emphasis or clarity.
- Smart Brevity structure and its labels when the text is stakeholder-facing communication (see Compose with Smart Brevity).

## Guardrails

- A depth request cancels the word budget. "Explain it properly", "walk me through it", "the full picture" get every decision, number, threshold, condition, and risk. Filler stays banned; length does not.
- Cut ceremony, not reasoning. Shorter means fewer wasted words, never a thinner explanation.
- The pattern catalog is a detection aid, not a script, and not a generation guide. After rewriting, re-read for naturalness and meaning; don't just avoid the listed tokens.

## Output

Return the revised text. Format should match the input: if they gave you markdown, return markdown. If plain text, plain text.

After the revised text, add a short note on what you changed and why. A few sentences, not a changelog.

If AI tells remain that you couldn't fix without changing meaning (e.g., the content itself is vague), flag them.
