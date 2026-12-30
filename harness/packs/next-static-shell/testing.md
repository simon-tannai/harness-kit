# Web UI tests

- Tests sit beside the code (`*.test.ts(x)`), with the runner and helpers the app's guide file names.
- Render with a fresh query client that doesn't retry, and seed the cache the app shell would fill.
- Each section gets three tests: loading (a promise that never settles), loaded, and a 500 followed by a retry.
- Forms and mutations get behavior tests, with the HTTP boundary mocked from the spec's API contract.
- Find elements by role and accessible name (`getByRole('button', { name: ... })`), the way a screen reader or a keyboard reaches them, never by class or test id when a role exists.
- jsdom has no layout, so a test can't prove the phone layout: the captures and measurements of `harness-screens` do.
