# Coding Interview Practice

A browser-based mock interview IDE. Pick a problem, write a real solution in a proper code
editor, run it against the test cases, then replay your own keystrokes to see how you
actually got there.

🔗 **Live:** [codinginterviewpractice.dev](https://codinginterviewpractice.dev)

> The hosted site is a demo. Code execution runs on a separate self-hosted sandbox that is
> not guaranteed to be up, so Run may come back unavailable there. Everything else on the
> site works regardless, and running it locally against your own sandbox gets you execution
> back.

---
https://github.com/user-attachments/assets/2809ad8b-c0d5-44ec-bec7-9cfa49908753


## Why this exists

I have tried a lot of other sites for practising coding problems, and the thing that kept
bothering me was what happens when you get stuck. Usually the only way forward is to open
someone else's finished solution, which hands you the answer but not the route to it. I
wanted something that nudges you towards the approach instead, by hinting at the data
structure worth reaching for or the complexity you should be aiming at, and leaves the
implementation to you.

The other thing I missed was decent autocomplete. Seeing which methods are available as you
type is one of my favourite parts of writing code in an editor, and it matters most in
Python, where there are so many built-in methods that remembering the exact spelling of each
one becomes its own small task. So the editor here ships with a curated set of them, scoped
to what these problems actually need.

I also wanted room to write my own problems. A fixed list goes stale once you have been
through it, so you can author a problem in the app, export it as JSON, and hand it to
someone else to attempt.

## What you can do

- Solve problems in **Python, JavaScript, TypeScript, Java or C++**, in a real Monaco (VS
  Code) editor with syntax highlighting and the curated autocomplete mentioned above.
- Run your code against the problem's test cases and get a verdict per case, along with a
  "how close were you" bar. Compile errors and timeouts come back as something readable
  rather than a blank failure.
- Replay any attempt keystroke by keystroke on a scrubber, at whatever speed you want.
- Time yourself counting up, or set a countdown if you are practising for a real slot.
- Ask for an AI hint, which gets more specific each time you ask instead of giving the game
  away on the first one. Once you have solved the problem you can also get a written review
  of what you wrote.
- Get a Big-O estimate for your solution, worked out locally in the browser.
- Follow a curated track rather than picking at random. Eight of them ship today:
  Interviews, Easy Warmup, Blind 75 (in catalog), Dynamic Programming, Trees & Linked Lists,
  Two Pointers & Sliding Window, Hard Mode, and Demon List.
- Read up on a pattern before attempting it. The revision pages cover 14 patterns and data
  structures, each with what it is, the signals that should make you reach for it, a short
  code sketch, and problems in the catalog to go and try it on.
- Author your own problems through a form, or drag a `.json` file straight in. You can edit
  them in place afterwards and export any problem back out to share.
- See at a glance which problems you have solved and which you started but never finished,
  filter the list down to either, and resume an unfinished attempt straight from its row.
- Track progress across sessions: solved counts by difficulty, a daily streak, time spent,
  and a **review queue** of what to attempt next - the problems you started and never
  finished, plus the ones you solved long enough ago to be worth redoing.
- Sign in with Google or email to save sessions, then resume or replay them later. You can
  delete the ones you no longer want, and delete your account outright if you want to leave.

The catalog holds 109 built-in problems, weighted towards the easier end: 55 easy, then 36
medium and 18 hard, and it keeps growing.

> New here? The [**User Guide**](./docs/USER-GUIDE.md) walks through every feature properly.

## How some of it works

The parts that took the most thought, in case you are reading the source rather than using
the app.

**One problem definition, five languages.** A problem is authored as a single JSON object
holding a description, parameter metadata, test cases, and a per-language harness. The
harness is what adapts the same stdin fixture to each toolchain, so one authored problem
yields a working Python stub and a working C++ stub without the author writing either.
Adding a language is a matter of teaching the builder one more target rather than rewriting
109 problems. `scripts/add-problems.py` emits these definitions, and `problems.data.test.ts` is a
catalog integrity suite that fails the build if a problem is internally inconsistent.

**The catalog ships in two halves.** Starter code, hidden harnesses and test cases are about
three quarters of the catalog by size and are useless to someone browsing the problem list,
so they live in `problem-runtime.json`, keyed by problem id, and are fetched only when a
session or a replay opens. `problems.json` keeps the half that renders a list - which is
what every visitor downloads, and which the split cut from 49 kB to 22 kB gzipped. The
`useProblem` hook joins the two back together, and the integrity suite fails if either half
gains a problem the other does not have.

**Judging answers that have no single correct output.** Most problems can be compared as
strings. Some cannot: Letter Combinations is correct no matter what order the combinations
come back in, so comparing stdout to one canonical answer fails perfectly good solutions. A
problem can declare `judge: 'unordered'`, which compares results as a multiset instead, so
order stops mattering while duplicates still do. Not every problem fits even that. Course
Schedule II has many valid topological orders that are not permutations of each other, so it
needs a validator that re-checks the constraints rather than any kind of comparison, and it
is deliberately not in the catalog yet.

**Replay is recorded, not reconstructed.** Monaco's change events get turned into a
timestamped keystroke log, stored per session, and played back through a scrubber. It is an
append-only log of edits rather than periodic snapshots, which is what makes scrubbing to an
arbitrary point possible. That log can reach a few megabytes per session, so the history and
progress pages never select it. A generated column on the table carries the one fact those
pages actually wanted, which is how much was typed.

**What to practise next is derived, not stored.** The review queue is computed from the
session rows that already exist, so there is no scheduling table to migrate, keep in sync,
or backfill, and deleting a session genuinely un-does its effect on the queue. Problems
you never finished rank above problems that have merely aged, and they reopen the saved
attempt rather than a blank editor. A problem that is merely due starts from the starter
code, because being handed the solution you are trying to recall is not practice. The
problem list and the track pages mark unfinished problems from the same derivation, so the
pages cannot disagree about what is unfinished or which attempt to resume. The spacing
ladder (3, 7, 21 then 60 days) keys off how many times you have solved a problem rather
than its difficulty: repetition count already carries the retention signal, and one axis
keeps the "due in 7 days" the page shows explainable.

**Everything a user owns is isolated in the database.** Saved sessions and custom problems
sit behind Postgres row level security, so a user can only ever reach their own rows, and
the policy is enforced by the database rather than by application code remembering to filter.
**Unsaved code is a draft, not a session.** Work in progress is kept in `localStorage`, so
that guests lose nothing either and typing costs no requests. Drafts are filed by user, and
signing in picks up a guest's but never another user's. One made to a saved session also
remembers the version it started from: if that has been saved again from another device since,
the draft opens as a new attempt rather than overwriting it.

Custom problems are stored as a single jsonb blob of the problem definition, which means new
optional fields need no migration.

Sharing a replay is the one deliberate exception, and it goes through a database function
rather than a wider policy. A policy can say which rows are visible but not that the visitor
must already have the link, so a "shared rows are readable" policy also makes them listable.
`get_shared_replay(id)` returns one shared attempt, without the owner's id or AI feedback,
and nobody else has any access to the table. `databaseAccess.test.ts` checks this by running
the real migrations on an in-process Postgres (PGlite), because the rest of the suite mocks
Supabase and so cannot notice a policy or grant that is wrong.

**AI stays behind a proxy.** Hints and reviews go through Supabase Edge Functions, so no API
key is ever in the browser bundle, and the provider can be swapped without touching the
frontend. The Big-O estimator is deliberately not an AI call at all. It runs locally, costs
nothing, and works offline.

## Running it locally

You need Node 20 or newer.

```bash
git clone https://github.com/MNewson21/CodingInterviewPractice.git
cd CodingInterviewPractice
npm install
npm run dev
```

That gets the app open with the full catalog and the editor working. Two things are external
and optional:

| Variable                                            | What it does                                |
|-----------------------------------------------------|---------------------------------------------|
| `VITE_PISTON_URL`                                   | Your [Piston](https://github.com/engineer-man/piston) sandbox, which is what actually runs submitted code. Without one, Run reports the service as unavailable and nothing else is affected. |
| `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`    | Your Supabase project, which backs sign-in and saved sessions. Leave both unset and the editor still works, you just cannot sign in or save anything. |

Put them in a `.env.local` at the project root, noting the leading dot.

A Supabase project also needs the tables: run the files in `supabase/migrations/` in number
order, in the SQL editor or with the Supabase CLI. On a site that is already live, 0007 and
0008 go either side of a deploy - run 0007, deploy the web app, then run 0008. The comments
at the top of each say what breaks otherwise.

### Scripts

| Command              | What it runs                                                      |
|----------------------|-------------------------------------------------------------------|
| `npm run dev`        | Vite dev server                                                   |
| `npm run build`      | Typecheck, then a production build                                |
| `npm run preview`    | Serve the built output                                            |
| `npm run typecheck`  | `tsc --noEmit` on its own                                         |
| `npm run lint`       | ESLint over `src/`, `scripts/` and the config (warnings fail too) |
| `npm run lint:fix`   | The same, applying the auto-fixable ones                          |
| `npm test`           | Full Vitest run                                                   |
| `npm run test:watch` | Vitest in watch mode                                              |
| `npm run coverage`   | Vitest with a V8 coverage report                                  |

Worth knowing: `npm test` does not typecheck, so run `npm run typecheck` separately before
you trust a green suite.

Lint config lives in `eslint.config.js` (flat config). It is mostly there for
`eslint-plugin-react-hooks`, which catches the one class of bug the type checker is blind
to - a hook called conditionally, or an effect whose dependency array has drifted from its
body. Three environments are configured separately because they do not share globals: the
browser/ESM app under `src/`, the CommonJS tooling under `scripts/`, and the root
tooling config. `supabase/functions/` is excluded on purpose - it is Deno, and `deno.yml`
lints it instead.

`npm run lint` runs with `--max-warnings=0`, so a warning fails it exactly like an error
does and CI stays clean rather than accumulating a backlog nobody reads. Every rule is at
its recommended severity; the one deliberate adjustment is `no-unused-vars`, which ignores
`_`-prefixed names to match the convention tsconfig already enforces.

Of the rules, `react-hooks/set-state-in-effect` is the one that shaped the code most. It
fires on an effect whose body writes React state synchronously, because that costs an
extra render. Five sites tripped it and were reworked to derive the value instead of
resetting it in an effect: `useProblemProgress` and `ProgressPage` tag their fetched data with
the user id it belongs to and fall back to the empty state when it does not match,
`ReplayPlayer` derives "the playhead is at the end" rather than writing `playing` back,
and `SessionPage` keys its save message to the problem being worked on and triggers
auto-save from the run-finished callback (`RunPanel`'s `onResults`) instead of an effect
watching the results.


## Tech stack

| Layer            | Choice                                            |
|------------------|---------------------------------------------------|
| Frontend         | Vite + React 19 + TypeScript (SPA)                |
| Styling          | Tailwind CSS v4                                   |
| State            | Zustand, one store per concern                    |
| Routing          | React Router v7                                   |
| Editor           | Monaco (`@monaco-editor/react`)                   |
| Auth + database  | Supabase (Postgres with Row Level Security)       |
| AI proxy         | Supabase Edge Functions (Deno), provider-agnostic |
| Code execution   | Self-hosted [Piston](https://github.com/engineer-man/piston) sandbox |
| Testing          | Vitest, run in CI by GitHub Actions               |
| Linting          | ESLint (flat config) + `eslint-plugin-react-hooks` |

## License
[MIT](./LICENSE)
