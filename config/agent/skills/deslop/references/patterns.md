# Pattern Catalog

## How to read this catalog

Patterns are ordered strongest first. §1 to §9 justify an edit on a single sighting.

Some patterns are marked **weak alone.** A careful human writer may produce any one of them on purpose, so act on a weak-alone pattern only when other tells appear in the same passage. A tell counts in proportion to how rarely a careful writer would choose it deliberately.

The catalog is a detection aid, not a generation template. Read it while editing existing text. Do not copy its language into a rewrite; when you finish, re-read the result for naturalness and meaning, not for token-avoidance. A list of banned words can tempt a model to reach for them.

Patterns derive from Wikipedia's "Signs of AI writing" (WikiProject AI Cleanup) at https://en.wikipedia.org/wiki/Signs_of_AI_writing and from the MIT-licensed humanizer skill by blader.

## 1. AI vocabulary

Words that almost always signal model output:

`delve`, `crucial`, `pivotal`, `vibrant`, `vital`, `foster`, `showcase`, `underscore`, `interplay`, `garner`, `enhance`, `renowned`, `nestled`, `additionally`, `moreover`, `furthermore`, `landscape` (figurative), `paradigm`, `myriad`, `plethora`, `tapestry`, `multifaceted`, `nuanced` (as filler), `robust` (outside engineering), `seamless`, `cutting-edge`, `groundbreaking`, `realm`.

Phrases to cut or rephrase:

`in the realm of`, `excited to announce`, `let's dive in`, `plays a key role`, `commitment to excellence`, `it's important to note`, `in conclusion`, `at the end of the day`, `it's worth noting that`, `when it comes to`, `in today's world`, `the landscape of`.

2026 additions: casual metaphors and hedges that spread fast:

`load-bearing` (figurative), `smoking gun`, `hand-waving`, `the real tension`, `move` as a noun (the right move), `invariants` (in casual prose), `quintile` / `decile` as casual counters, `heterogeneous` (for ordinary variety), `reflexive hedging`, `honest framing`, `worth stating plainly`, `worth naming precisely`.

Simpler substitutes:

| AI version | Write instead |
| --- | --- |
| serves as | is |
| stands as | is |
| utilize | use |
| facilitate | help |
| leverage | use |
| in order to | to |
| due to the fact that | because |
| at this point in time | now |
| has the ability to | can |
| a wide range of | many / various |
| on a daily basis | daily |
| in the process of | (cut; just use the verb) |
| plays a crucial role in | matters for / helps with |

## 2. Significance inflation

AI turns plain facts into major turning points.

Before:
> The Statistical Institute of Catalonia was officially established in 1989, marking a pivotal moment in the evolution of regional statistics in Spain.

After:
> The Statistical Institute of Catalonia was established in 1989 to collect and publish regional statistics independently from Spain's national statistics office.

Watch for: `stands as`, `serves as`, `is a testament`, `is a reminder`, `crucial role`, `pivotal role`, `underscores`, `highlights`, `reflects broader`, `symbolizing`, `setting the stage for`, `represents a shift`, `evolving landscape`, `indelible mark`, `deeply rooted`, `game-changer`, `redefining`.

## 3. Promotional language

AI drifts into brochure mode, especially for places, products, and organizations.

Before:
> Nestled within the breathtaking region of Gonder, Alamata stands as a vibrant town with a rich cultural heritage and stunning natural beauty.

After:
> Alamata is a town in the Gonder region of Ethiopia, known for its weekly market and 18th-century church.

Watch for: `boasts`, `vibrant`, `rich` (figurative), `profound`, `enhancing`, `showcasing`, `commitment to`, `natural beauty`, `nestled`, `in the heart of`, `groundbreaking`, `renowned`, `breathtaking`, `must-visit`, `stunning`, `world-class`, `state-of-the-art`.

## 4. Participle padding

Chains of -ing words that pad sentences without adding information.

Before:
> The temple's colors resonate with the region's beauty, symbolizing local bluebonnets and the Gulf coast, reflecting the community's deep connection to the land.

After:
> The temple uses blue, green, and gold. The architect said these reference local bluebonnets and the Gulf coast.

Watch for: `highlighting`, `underscoring`, `emphasizing`, `ensuring`, `reflecting`, `symbolizing`, `contributing to`, `cultivating`, `fostering`, `encompassing`, `showcasing`, `demonstrating`, `illustrating`.

## 5. Vague attributions

Name the source when you can.

Before:
> Experts believe it plays a crucial role in the regional ecosystem.

After:
> The river supports several endemic fish species, according to a 2019 survey by the Chinese Academy of Sciences.

Named people, organizations, dates, and numbers make claims trustworthy. "Studies show" is almost always replaceable with a specific citation or should be cut.

## 6. Copula avoidance

AI dodges `is` and `are` with clunky alternatives.

Before:
> Gallery 825 serves as LAAA's exhibition space. The gallery features four spaces and boasts over 3,000 square feet.

After:
> Gallery 825 is LAAA's exhibition space. The gallery has four rooms totaling 3,000 square feet.

Watch for: `serves as`, `stands as`, `marks`, `represents`, `functions as`, `boasts`, `features`, `offers`, `constitutes`.

## 7. Rule of three

Three-item lists aren't wrong, but AI reaches for them reflexively. A single triad is fine; the tell is when they appear in every paragraph.

Before:
> The event features keynote sessions, panel discussions, and networking opportunities. Attendees can expect innovation, inspiration, and industry insights.

After:
> The event includes talks and panels. There's also time for informal networking between sessions.

Two items is fine. Four is fine. The problem is when every sentence has exactly three.

## 8. Contrastive negation

"Not only X but Y" and "It's not just X, it's Y." AI's default intensifier. Watch for the split form across sentences ("This does not mean X. It means Y.") and the clipped negative tail ("..., no guessing").

Before:
> It's not just about the beat; it's part of the aggression and atmosphere. It's not merely a song, it's a statement. The real question isn't whether we should adopt AI, it's whether we can afford not to.

After:
> The heavy beat adds to the aggressive tone. We plan to adopt AI tools next quarter.

Before (split form):
> This does not mean every choice is equal. It means there is no external system that confirms which choice is right.

After:
> No external system confirms which choice is right, although the choices still have different consequences.

Use these forms only when there's a real, meaningful contrast. Most of the time, just state the positive claim.

## 9. Elegant variation

AI cycles synonyms when repetition would be more natural.

Before:
> The protagonist faces challenges. The main character must overcome obstacles. The central figure eventually triumphs. The hero returns home.

After:
> The protagonist faces many challenges but eventually triumphs and returns home.

Repetition is human. Forced synonym rotation is not.

## 10. False ranges

Decorative ranges that gesture at breadth without adding content.

Before:
> Our journey has taken us from the singularity of the Big Bang to the grand cosmic web, from the birth of stars to the enigmatic dance of dark matter.

After:
> The book covers the Big Bang, star formation, and current theories about dark matter.

## 11. Em dashes are the loudest punctuation tell

Models use em dashes far more than people do, often several per paragraph. This is the single most reliable punctuation tell, so treat it as a hard rule for the text you produce: aim for zero. A comma, a period, or a reworded sentence almost always reads better. When you are judging someone else's draft instead of rewriting it, a single dash is **weak alone** and only a cluster is a tell. The zero target applies to what you write, not to what you diagnose.

Before:
> The term is primarily promoted by Dutch institutions -- not by the people themselves. You don't say "Netherlands, Europe" -- yet this continues -- even in official documents.

After:
> The term is primarily promoted by Dutch institutions, not by the people themselves. You don't say "Netherlands, Europe", yet this continues even in official documents.

How to remove one, in order of preference:

1. End the sentence and start a new one.
2. Use a comma, if the aside is short.
3. Restructure so the aside becomes a clause.
4. Delete the aside if it adds nothing.

Do NOT swap an em dash for parentheses. That trades one tell for another, and nested parentheses are worse. Also:

- A colon introduces a list or an example, never a mid-sentence connector.
- Use straight quotes and apostrophes, not curly ones.

If a sentence needs more than one em dash to hold together, the sentence is the problem, not the punctuation.

## 12. Inline-header lists and boldface

Bullet lists where each item starts with a bold label, especially when the labels are obvious.

Before:
> - **User Experience:** The UX has been significantly improved.
> - **Performance:** Performance has been enhanced through optimized algorithms.
> - **Security:** Security has been strengthened with end-to-end encryption.

After:
> The update improves the interface, speeds up load times through optimized algorithms, and adds end-to-end encryption.

Prose or simple lists are almost always better when the labels aren't doing real work.

Exception: stakeholder-facing briefs written with the `smart-brevity` skill use bold labels (`**Why it matters:**`, `**By the numbers:**`, `**Action:**`) that do real scanning work. Keep those labels and their layout when de-slopping that kind of text.

## 13. Filler, hedging, and generic conclusions

Sentences that explain nothing.

Before:
> It is important to note that the data shows the system has the ability to process more requests.

After:
> The data shows the system can process more requests.

Before:
> The future looks bright. Exciting times lie ahead as we continue this journey toward excellence.

After:
> The company plans to open two more locations next year.

## 14. Communication artifacts

Chatbot residue that leaked into a draft.

Watch for: `Great question!`, `I hope this helps!`, `Let me know if you'd like...`, `Certainly!`, `Of course!`, `You're absolutely right!`, `As of my last training update...`, `While specific details are limited based on available information...`, `Happy to help!`.

The compliment sandwich: an opener that flatters before it answers, like "You're right to push back, and that's on me." Cut the flattery and start with the answer.

## 15. Pseudo-profound flourishes and fake aphorisms

State what something does. Skip the grand framing. An aphorism sounds like wisdom but carries no information; the fix is always the checkable fact hiding behind it.

Watch for: `This changes everything.`, `The implications are staggering.`, `We're witnessing the emergence of...`, `This is just the beginning.`, `The future of X is Y.`, `In an era where...`, `In a world where...`, `the real question is`, `at its core`, `in reality`, `what really matters`, `fundamentally`, `the heart of the matter`, `the architecture of`, `the currency of`, `the language of`, `X becomes a trap`, `X is not a tool but a mirror`, and the fake-aphorism shape `X is the unlock`, `X is what leaves the room`.

Before:
> Instrumentation is the unlock.

After:
> We could not tell which endpoint was slow until we added per-route timing.

## 16. Dying metaphors

Worn-out metaphors that read as filler.

Avoid: `toe the line`, `Achilles' heel`, `level playing field`, `play into the hands of`, `hotbed`, `at the end of the day`, `double-edged sword`, `tip of the iceberg`, `game-changer`, `paradigm shift`.

Use simple verbs when they do the job.

## 17. Staccato and monotone rhythm

Too many short declarative sentences in a row feels robotic. Too much polished uniformity feels equally artificial.

Before:
> The experiment produced interesting results. The agents generated 3 million lines of code. Some developers were impressed. Others were skeptical. The implications remain unclear.

After:
> I genuinely don't know how to feel about this one. 3 million lines of code, generated while the humans presumably slept. Half the dev community is losing their minds, half are explaining why it doesn't count.

Vary sentence length. Let some run long, and let others land short. Real writing has texture.

## 18. Extrapolation to universal principles

Keep claims at the scale of the evidence.

Before:
> Once you experience fast deploys, slow CI feels completely unacceptable.

After:
> Fast deploys cut our release cycle from two weeks to a day.

State what happened. Skip the universal lesson unless the source supports it.

## 19. Transition word overuse

**Weak alone.**
AI leans on transition words as connective tissue between sentences that don't need it.

Watch for overuse of: `However,`, `Moreover,`, `Furthermore,`, `Additionally,`, `Nevertheless,`, `Consequently,`, `Meanwhile,`, `Notably,`, `Importantly,`, `Ultimately,`, `Indeed,`.

Most of the time, the logical connection is obvious without the transition word. Cut them and see if the text reads better.

## 20. Passive voice clusters

**Weak alone.**
AI defaults to passive construction more than most human writers. One passive sentence is fine. Several in a row make prose feel evasive or bureaucratic.

Before:
> The decision was made by the team. The rollout was approved by leadership. A timeline was established by the project manager.

After:
> The team decided to proceed. Leadership approved the rollout, and the project manager set a timeline.

Not every passive is wrong. Use it when the actor is unknown, unimportant, or when you want to emphasize the object. But if you can name who did the thing, name them.

## 21. Vague demonstratives

**Weak alone.**
"This" without a clear referent. AI uses bare "this" as a transition between ideas, forcing the reader to guess what it refers to.

Before:
> The API now supports batch processing. This is important because it reduces overhead. This highlights the need for better documentation.

After:
> The API now supports batch processing, which reduces overhead. The new feature also needs better documentation.

If "this" could refer to more than one thing in the previous sentence, replace it with the specific noun, or restructure.

## 22. Performative meta-commentary

The text narrates what it's about to do instead of doing it.

Before:
> Let's explore the key factors. Let's take a closer look at the data. Let's break this down into three parts.

After:
> (Just start with the factors, the data, or the parts.)

Watch for: `Let's explore`, `Let's dive into`, `Let's take a closer look`, `Let's break this down`, `Let's unpack`, `It's worth exploring`, `We need to examine`. These are stalling. Cut them and start with the content.

## 23. Density mistaken for concision

Asked to be concise, a model often produces text that is shorter but more cryptic, packed with compressed coinages the reader has to decode. That is dense, not concise.

Before:
> They're tightening, term-locking, and having the counter-probe answer loaded.

After:
> They are reducing how much work a page can do, fixing the definitions of key terms, and preparing an answer for the follow-up question.

Few words, plain words. If the reader has to unpack a phrase, it is not concise.

## 24. The generic-sentence test

A triage rule for every sentence: if it would fit unchanged into a different person's, company's, or project's text, it is filler. This catches filler no word-list flags.

Before:
> This is a solid approach that should improve things.

After:
> The retry loop hides the DNS failure.

Specifics are what make a sentence belong to this text.

## 25. Mechanism, not feeling

Say what happens, not what it makes you feel. A feeling is unverifiable; the mechanism behind it is a fact.

Before:
> The type system gives you confidence in your code.

After:
> A column rename fails the build, so stale queries never reach production.

If a sentence cannot be restated as a fact, a number, or an instruction, cut it.

## 26. Quiet formatting, and some mess

Perfect formatting is its own tell. Let structure look like a person made it.

- Sentence-case headings, not Title Case Every Word.
- No decorative emoji.
- Bold a term only when the reader will meet it again, not every proper noun and not every lead-in.
- Use the natural number of items; do not force three.
- Repeat the right word instead of cycling synonyms.
- Curly quotation marks (like those used in some word processors) appear where the writer or target format uses straight quotes ("..."). **Weak alone.**

## 27. Argumentative framing and combat metaphors

Models dress ordinary statements in the language of a debate or a fight, which reads as performance rather than a claim.

Watch for: `here's where I'd push back`, `here's where I'd hold the line`, `let me steelman`, `carry the argument`, `the real tension`, `the smoking gun`, `load-bearing` (figurative).

Replace with the plain claim and its evidence: "This costs more than it saves, because..."

## 28. Diff-narration

Describing a revised document as a changelog against an earlier version, so a fresh reader cannot follow it.

Before:
> We changed the retry count from 3 to 5, removed the old timeout, and reworked the error section.

After:
> The client retries five times and gives up after 30 seconds.

Write the current version as it stands, for someone who never saw the draft.

## 29. One-line closers and dramatic fragments

A one-sentence paragraph that restates the point before it, or a row of fragments used for emphasis. These lines ask the reader to pause on a claim instead of adding to it. A short sentence is fine when it carries a new fact.

Watch for: "That is the real win.", "Read that again.", "Let that sink in.", "Every. Single. Day.", ALL-CAPS words.

Before:
> Caching cuts repeat work.
>
> That is the real win.

After:
> Caching cuts repeat work.

## 30. Staged run-up openers

The writer announces that the point is coming instead of just making it. This stages a moment of importance or candor that adds no information.

Watch for: "Let's dive in.", "Here's what you need to know.", "Let's break this down.", "Now let's look at.", "Without further ado.", "The thing is.", "Real talk.", "Honestly?" used as a standalone opener.

Note: "Honestly" or "look" inside a casual sentence is ordinary speech; the tell is the standalone announcement before a routine claim.

Before:
> Let's dive into how caching works. Here's what you need to know.

After:
> Caching stores data at multiple layers to speed up requests.

## 31. Objections nobody raised

The text answers or rejects something that appears nowhere else. This is often a leftover from an earlier draft or a model's attempt to sound balanced. An objection the text actually attributes and answers in full is fine. Several unrelated rejections in a row are a stronger sign than one.

Watch for: "I'm not saying", "To be clear", "Don't get me wrong", "This is not to say", "A tempting approach would be", "You might think, but", "It would be easy to just".

Before:
> I'm not saying documentation doesn't matter. The issue is whether the agent can use the instruction when it acts.

After:
> The issue is whether the agent can use the instruction when it acts.

## 32. Vague connection

**Weak alone.**

Two things are said to be connected without saying how. If the source does not name the relationship, keep the vague wording rather than inventing a role.

Watch for: "associated with", "in connection with", "linked to", "connected to", "tied to".

Example: "Associated with the orchestra" hides whether the person founded it, ran it, or consulted for it.

Before:
> He is associated with the Rajhans Orchestra, which he founded.

After:
> He founded the Rajhans Orchestra.

## 33. Hyphenated pairs everywhere

**Weak alone.**

Watch for: cross-functional, client-facing, data-driven, decision-making, high-quality, real-time, long-term, end-to-end.

Rule: keep the hyphen before a noun when grammar needs it ("a high-quality report"), drop it after the noun ("the report is high quality").

Before:
> The report is high-quality and data-driven.

After:
> The report is high quality and data driven.

## 34. Repeated sentence openings

**Weak alone.**

Several sentences in a row start with the same subject, usually "she" or "he". Fix by merging sentences, changing the subject, or starting with the action.

Note: A writer may repeat an opening for rhythm ("She came. She saw. She conquered.").

Before:
> She noted the door. She noted the lock. She filed both away.

After:
> She noted the door and its lock, then filed both away.

## 35. Knowledge-limit disclaimers and guesses

The text says where the model's knowledge ends, or admits it found no source and then fills the gap with a plausible guess. This is a serious tell because it invents content. State what the source does not show, or cut the sentence. Never present a guess as a fact.

Some of the same phrases appear in §14 when they are chat residue rather than a knowledge limit. The difference is what the sentence does: §14 is a wrapper left on the answer, this one is a guess dressed as an answer.

Watch for: "as of [date]", "up to my last training update", "while specific details are limited", "based on available information", "not publicly available", "not widely documented", "likely grew up", "it is believed that".

Before:
> While specific details are limited, she likely grew up in a middle-class household.

After:
> Her early life is not documented in the available sources.

## 36. A heading restated in the first sentence

A heading is followed by a one-line paragraph that repeats it before the real content starts. Cut the repeated sentence.

Before:
> ## Performance
>
> Speed matters.

After:
> ## Performance

## Quick reminders

- Read aloud before you stop.
- Favor specifics over abstractions when the facts are available, and keep helpful repetition if it sounds human.
- Add voice sparingly. Only where the context benefits from it.
- When in doubt, shorter is better, but never at the cost of meaning. The goal is natural, not clever; don't replace one kind of artificiality with another.
- Count your em dashes and curly quotes before you stop. Zero of each is the target.

## When not to act

Leave a watched phrase alone inside a quotation, a title, a proper name, or a passage that discusses the phrase rather than uses it. Salutations and sign-offs on a letter are not chatbot residue. Text written before 30 November 2022 is not AI-written. No single tell proves anything, and several tells together are the safeguard.

Protect human markers rather than flattening them:

- A specific unusual detail that would be hard to invent.
- Mixed or unresolved feelings.
- Era-bound slang and in-jokes.
- A deliberate first-person choice.
- A genuine aside or self-correction.

Removing tells is half the job, and sterile voiceless prose is its own tell.
