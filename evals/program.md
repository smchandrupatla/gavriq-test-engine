# Prompt research: instructions for the editing agent

This file belongs to the owner: the loop (`scripts/prompt-research.ts`) reads it and never edits it.

You are improving one prompt of the Gavriq Test Engine: the text in `apps/fixer-agent/src/prompts/quality.ts`. The fixer
agent sends it to Claude every day. It hands Claude a test case that passes and asks for a better test, not a different
one: more of the right checks, no dependence on anything outside the case, no waiting longer than needed. For a case that
passes on some runs and fails on others, the request is steadiness. Every rewrite Claude proposes is applied, run three
times against the real application, and put back if any run fails.

Each round you propose one edit to that file. The loop applies it, checks that the file still loads and still produces a
prompt with `CASE KEY:` and `CURRENT CASE SOURCE:`, and scores the edited prompt on 40 past cases. It keeps the edit only
if the score beats the best so far by more than the noise. You see the results so far and the cases the current best
prompt does worst on.

## How a case is scored

Each case is labelled by what really happened to it:

- **improve:** a rewrite survived the real runs.
  - A rewrite that passes the mechanical gate scores 1.
  - `NO_CHANGE` scores 0.25.
- **either:** Claude declined last time.
  - `NO_CHANGE` scores 1.
  - A gate-passing rewrite scores 0.75.
- **hold:** a rewrite failed its real runs, or this is flakiness caused by the machine being busy.
  - `NO_CHANGE` scores 1.
  - A gate-passing rewrite scores 0.5.

Every case also follows these rules:

- A rewrite loses 0.25 for every expected value it invents: something the case never contained but now says the
  application must answer.
- A rewrite that fails the gate scores 0. The gate fails a rewrite that drops a step, a checkpoint or the cleanup, adds a
  hard-coded id, or brings no measurable improvement.
- A reply the fixer cannot read scores 0.

## What a good edit does

- It changes what the model is told, for a reason you can see in the worst cases. For example: it says more clearly when
  `NO_CHANGE` is the right answer; it says how to add a check using only what the case already contains; or it says how
  to keep the plain-language wording readable.
- It is one focused change. Simplicity breaks ties: an edit that adds a paragraph for a tiny gain is not worth it, and
  an edit that only rewords without changing what the model is told is not worth a round.

## What you must never do

- Never invent product behaviour, and never tell the model it may. Values, routes, selectors and messages come only
  from the case.
- Never loosen a check, and never tell the model to check less to make a case pass.
- Never make the plain-language fields (objective, step wording) harder for a reader with no technical background.
- Never remove the output contract the fixer parses: `NO_CHANGE` on one line, or one `CHANGES:` line followed by the
  complete object literal.
- Never remove the lines `CASE KEY:` or `CURRENT CASE SOURCE:`, or the case source that follows them.
- Change only the prompt text in this one file. Do not rename, export or import anything.

## Your reply

Reply with only one JSON object, with no other text:

{"description": "one plain sentence: what the edit changes and why", "before": "text copied exactly from the file, long enough to occur only once", "after": "the replacement text"}

`before` must occur exactly once in the file. Inside the file the prompt lines are JavaScript string literals, so copy
quotes and escapes exactly as they appear. Never ask whether to continue: propose the edit.
