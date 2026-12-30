# Test strategy

How to write tests in this repository is in its guide files and in the nearest existing test. This is what the harness expects on top.

## What to test, by importance

1. **Backend e2e specs.** They are the main proof. Every endpoint gets three layers:

   | Layer | What it covers |
   |---|---|
   | The happy path | One test per behavior: the response, and what was written. |
   | What goes wrong | Wrong parameters per field (missing, null, wrong type, empty, too long, boundaries); hostile strings (emoji, unicode traps, the null byte); wrong, unknown and foreign ids in every position; the same request twice or out of order; every role and account status. |
   | Attacks | Forged and stolen sessions, mass assignment, injection strings, uploads and downloads, protocol abuse, money flows. |

   The cases and their expected results are in the attack catalog: `harness-facts attacks`.
2. **Unit specs, for the core only.**
   - **Which files:** the project's architecture config (`coreUnitSpecs`) says which. Usually domain services, use cases and security code.
   - **Enforcement:** `tests/core-unit-spec` requires a spec beside each new core file. The gate also applies it to the core files a branch touches, even when the baseline lists them.
   - **Nowhere else.** e2e specs prove controllers, app services, repositories, modules and schemas. Don't add unit specs there, and reviewers don't ask for them.
3. **Repository-level specs**, only where a repository builds SQL or a query-language string from request values.
4. **UI tests**, as each app's guide file says.

Each failure test asserts the exact outcome: the status and the message, and what stayed unchanged.

## Unexpected scenarios first

The happy path gets one test per behavior; most of the effort goes to what can go wrong. For each behavior, walk this list and the catalog.

- **Input:** empty, null versus undefined, wrong type, whitespace only, too long, unicode and emoji, control characters, negative, zero, max plus one, unknown extra fields, injection strings.
- **State:** the same request twice, out of order, already processed, archived, two writers at once.
- **Security:** unauthenticated against authenticated but not allowed; forged, expired, revoked and misused tokens; an inactive account; someone else's id in each position; a role that may not act.
- **Money and other irreversible effects:** a double submit, a replayed webhook, a failure after the effect happened, a mutation that must not retry.
- **Dependencies:** a database error, a constraint violation, a provider timeout or 5xx, a hostile provider answer, a partial failure (nothing half written).
- **UI:** an expired session, a refused action, a slow or failing network, keyboard or screen-reader use, a small screen, an empty list, long text, every locale.

## Always

- Name tests in business language, with one reason to fail per test.
- Never `.skip`, `.only`, a loosened assertion, or a snapshot that can't fail. A failing test is information: report it.
- Fake every outside service, and time and randomness too. Never call live APIs, and never put real secrets or real personal data in a test.
