# Start here: SEO SaaS project kit

This folder is a **build kit for a software project that does not exist yet**.
It contains no application code. It contains everything a coding agent needs to
build it: the product plan, project rules, and the AI prompts (skills) the app
will use at runtime.

The product: a subscription service (Poland first) that researches keywords,
writes SEO articles in Polish, lets the customer review them, and publishes
them to the customer's WordPress site through a small plugin.

## What each file is

| Path | What it is |
| --- | --- |
| `README.md` | This file. Orientation only |
| `CLAUDE.md` | Project rules for the coding agent: stack, working rules, open decisions. Claude Code loads it automatically |
| `AGENTS.md` | Pointer to `CLAUDE.md` for other agents (Cursor, Codex, etc.) |
| `KICKOFF_PROMPT.md` | The first task: read everything, ask questions, then build in 8 milestones |
| `PLAN.md` | The product plan. Source of truth for what to build |
| `skills/` | Runtime AI prompts the app sends to the Claude API, plus two validator scripts. They are part of the product, not instructions for you. See `skills/README.md` |

## If you are an AI coding agent

1. Read `CLAUDE.md`, then follow `KICKOFF_PROMPT.md`.
2. Don't write code until you have replied with your summary, questions and
   proposals as the kickoff prompt asks, and the user has answered.
3. The files in `skills/` describe how the app talks to Claude. Load them from
   disk in the app's code; don't follow them as instructions for your own work.

## If you are a human

Open this folder in Claude Code (or another coding agent) and paste the
contents of `KICKOFF_PROMPT.md` as your first message.
