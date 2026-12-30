# NestJS backend tests

- **E2E specs sit beside their controller** [`tests/controller-e2e-spec`]. They use the real Nest modules and dependency injection; follow the project's facts for what is replaced (usually only the repositories or outside clients, each with a mock that implements its port).
- **The test app is set up like the real one.** It registers the same validation pipe and serializer, or schema tests pass for the wrong reason. A protection set up in `main.ts` (CORS, body limits, cookie options, an origin check) proves nothing in a test app that doesn't apply it: check before you test it.
- **Mocks hide the database.** Mocked repositories hide relation bugs, missing columns and missing module imports, and no payload reaches the database. So injection is proven at the boundary:
  - strict fields refuse the payloads;
  - free text reaches the mock unchanged, as a value;
  - where a repository builds a query from request values, a repository-level spec shows they travel as parameters.
- **Unit specs for the core.**
  - Build the class under test directly. Fake each port with functions typed by its interface, and fake the unit of work.
  - Write one test per business rule and per failure branch: each error result, and each dependency that fails.
  - Cover the boundaries (amounts, dates, statuses) and the unit of work: rolled back on failure, never committed twice.
  - For security code, test the hostile cases: forged, expired and misused tokens, tampered ciphertext, empty and huge inputs, expiry boundaries.
