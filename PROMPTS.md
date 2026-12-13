# AI assistance log

TrustVault was built with Claude (Anthropic) acting as a senior full-stack engineer and security architect, working in a
sandbox with a shell, PostgreSQL and a headless browser. The person submitting this project could not run anything locally,
so **every result in this repository was produced and checked in that sandbox**, and the person's instruction throughout
was: do not claim anything passed unless it was executed.

This file records the prompts at the level of intent. The prompts are paraphrased, not copied verbatim: the full text of the
earliest prompts was not available when this file was written, and inventing exact wording would be dishonest.
If the challenge needs verbatim prompts, export them from your own conversation history.

| Step | Prompt (intent) | Output | How it was checked |
| --- | --- | --- | --- |
| 1 | Act as senior full-stack engineer and security architect. Build TrustVault with the given stack and hard gates G1 to G5 and 14 requirements. First task: architecture, schema and design only; wait for approval. | Architecture and schema proposal | Reviewed and approved by the person with 10 clarifications (single Express boundary, 10 MB / 50-page limits, per-document admin delegation, audit anchors, recheck authorization on every page, private storage, real-PostgreSQL concurrency tests, document the email-verification limitation) |
| 2 | Module 1: project foundation | Monorepo, config validation, database roles, migrations | Tests executed on PostgreSQL |
| 3 | Module 2: authentication and session security only | Registration, Argon2id login, sessions, CSRF, rate limits | Tests executed; person asked for a review pass |
| 4 | Review Module 2: fix README roadmap, verify test counts, check imports, run checks | Corrections, corrected ZIP | Counts re-measured, not assumed |
| 5 | Module 3: core backend and security | Upload, sharing, view/download, revocation, audit chain and anchors | 279 tests on real PostgreSQL, clean-copy install, e2e check |
| 6 | Module 4: frontend, treating Module 3 as the source of truth; no invented endpoints; security requirements for session, CSRF, no private caching | React app, API layer, 63 web tests | Tests, typecheck, build, and a real-browser run against the real backend |
| 7 | Module 5: final integration, security verification, deployment preparation, documentation | Journey and injection tests, deployment files, final documents | See SECURITY-TEST-RESULTS.md |

## Working rules the person set, and followed

- Inspect before changing; preserve earlier modules, tests and migrations; never remove tests or weaken security to make something pass.
- Report what could not be run (Supabase, Docker image builds, real deployment) instead of implying it worked.
- Keep the code understandable for a technical interview: small modules, comments that state the security reason.

## Where the AI got things wrong during the project (and how it was caught)

- A session-expiry test run on a database set to Asia/Calcutta showed sessions 5.5 hours younger than they were. The cause was a time-zone assumption in the database adapter. Fix: UTC migration and a startup assertion.
- The viewer's alt text announced "Page 2" while page 1 was still displayed, which also made a live-check step race a revocation. Found by the live browser run; fixed by tracking the page actually shown.
- Several assertions in new tests guessed names (audit action names, HTTP 415 versus 422). They were corrected to match the real, already-tested server behaviour; the server was not changed.

Reviewers should treat all AI-written code as untrusted until it is understood and tested, which is why the tests and the threat model are part of the deliverable.
