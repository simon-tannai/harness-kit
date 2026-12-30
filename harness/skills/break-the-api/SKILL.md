---
name: break-the-api
description: Attack catalog for backend e2e specs that try to break an endpoint - hostile input and unicode, wrong and foreign ids, forged or stolen sessions, access control, injection, files, protocol abuse and money flows - with the result each one must give. Use when writing or reviewing e2e or security specs.
---

# Break the API

Use this catalog in two ways:

- **Red phase:** for every endpoint, sections 1 to 4 always, and sections 5 to 8 wherever the endpoint has that surface.
- **Attack phase:** everything that applies, then whatever reading the code suggests.

Write each case as a test: one reason to fail, named after the case. Use `it.each` tables so one row is one payload.

## Expected results

Take the expected result from the spec. When the spec is silent, use the project's security contract (`harness-facts security`). When that is silent too, use these defaults:

| Case | Expected |
|---|---|
| Invalid input | 400, with the field's message asserted |
| No valid session (missing, expired, invalid, forged) | 401 |
| Authenticated but not allowed, or the account is inactive | 403 |
| Unknown resource | 404 |
| Someone else's resource | What the guard answers today (403 or 404), the same on every route. Never the data. |
| Body too large | 413 |
| Unsupported content type | 415 |
| Too many attempts | 429 |
| Anything a client can send | Never a 500 |

Every refusal also proves four things:

- **Nothing changed:** no write call on the repository or client mock, and no call to a provider fake.
- **The body leaks nothing:** no stack trace, query text, file path, internal id, email or token.
- **Caching is as the contract says** for the route.
- **The logs stay clean:** spy on the logger. No body, email, code, token or internal id goes to it.

## 0. First: is the test app the real app?

Many protections are set up in the bootstrap (`main.ts`) and the root module, not in the feature module:

- the global authentication and account-status guards;
- the validation pipe and the serializer;
- the cookie plugin and its options;
- CORS and any origin check;
- the framework options: body limit, prototype-poisoning handling, proxy trust;
- the upload limits.

Check that the test app applies each of them the same way. If it doesn't, a test of that protection proves nothing either way. Test it where it is applied, and report the gap. A shared test-app builder that reuses the real bootstrap closes it.

## 1. When things go wrong: input

Send each value in every field it fits, one field at a time, and in path and query parameters too.

| Kind | Values |
|---|---|
| Shape | missing, `null`, `undefined` (omitted), wrong type, `""`, `"   "`, `{}` and `[]` in place of a scalar, an array where one value is expected |
| Length | max, max + 1, 10 000 characters, one character |
| Emoji | `"🎉"`, a family with joiners `"👨‍👩‍👧‍👦"`, a flag `"🇫🇷"`, a skin tone `"👍🏽"`, a name made only of emoji, emoji at max length (an emoji counts 2 or more in `.length`, so cuts can split it) |
| Unicode traps | NFD `"e\u0301"` against NFC `"é"`, zero-width `"\u200B"`, BOM `"\uFEFF"`, right-to-left override `"\u202E"`, a lone surrogate `"\uD800"`, non-breaking space `"\u00A0"`, full-width or Arabic-Indic digits `"０６"` `"٠٦"` |
| Control characters | null byte `"\u0000"` (Postgres and several other stores refuse it, so it must be a 400, never a 500), `"\r\n"`, tab, bell `"\u0007"` |
| Strings that look like values | `"null"`, `"undefined"`, `"true"`, `"NaN"`, `"0"`, `"-1"` |
| Numbers and amounts | `0`, `-1`, `-0`, `0.1`, `10.005` (below the smallest unit), `1e308`, `Number.MAX_SAFE_INTEGER + 1`, `"10"` as a string, `"1e3"`, `"0x10"`, `"1,5"`, `NaN` and `Infinity` sent as strings |
| Dates | `"2026-02-30"`, `"0001-01-01"`, `"9999-12-31"`, `"2026-12-31T23:30:00-01:00"` (another day and year in UTC: anything computed per day, month or year), a daylight-saving change in the project's time zone, `"2028-02-29"`, an epoch number for an ISO field |
| Collections | `[]`, 10 000 items, duplicates, wrong item types, 1 000 levels of nesting |
| Pagination and sort | page `0`, `-1`, `1.5`; size `0` and `1 000 000` (capped or 400); sort on an unknown column, on `password`, on `"name; DROP TABLE x"` |
| Business formats | email with spaces, upper case or a unicode local part; a phone number in every written form plus hostile ones; bank, tax and company identifiers with letters, spaces, a wrong length or a wrong check digit |

What a field may accept comes from the spec. A free-text field stores the exact string and returns it unchanged: assert the mock received it byte for byte, with no `\uFFFD`. A strict field (id, enum, email, phone, identifier, sort) answers 400.

When an email or a name decides which account is meant, case, spaces and NFC against NFD must never create a second account or reach someone else's.

## 2. Wrong ids

For every id the route takes, in the path, the body and the query:

- **Malformed:** `"abc"`, `""`, `" "`, `"null"`, `"../x"`, `"%2e%2e%2f"`, 500 characters, the right format with the wrong case.
- **Unknown:** a well-formed id that doesn't exist answers 404.
- **Internal:** when the API exposes public ids, an internal database id (`1`, `"1"`) never resolves a record.
- **Someone else's:** another user's, another tenant's or another organisation's id. You get the guard's answer and no data, and nothing is written.
- **Precedence:** when a guard can read an id from several places (params, body, query), send yours in one place and a foreign id in another, in every combination. The handler must act on the id the guard checked.
- **Pollution:** `?id=<yours>&id=<foreign>`. Repeated keys can arrive as an array, and guards run before validation. You get a 400 or the guard's refusal, never the foreign data.
- **Nested:** `{ "owner": { "id": "<foreign>" } }` and `{ "userId": "<foreign>" }` in bodies whose own fields don't ask for them.

## 3. Sessions: forged and stolen

Build the tokens with shared helpers: the app's real token library and test secret, and the cookie or header names from the contract.

Every one of these answers 401 on a protected route:

| Forged | Stolen or misused |
|---|---|
| no credential; an empty one; garbage | a refresh token sent as the access token |
| `alg: "none"` with no signature | a token issued for another app, audience or environment of the same company |
| signed with another secret or key | a refresh token after logout, if logout revokes it |
| payload changed, original signature kept | an older refresh token after a rotation, if rotation exists |
| `exp` in the past (fake the clock), `nbf` in the future, no `exp` | the token in the wrong place: if sessions live in cookies, a token only in `Authorization` or in the query string is ignored, and the reverse for bearer tokens. URLs never carry tokens. |
| a valid signature for a user who no longer exists | the credential twice with two values |
| from an identity provider: the wrong issuer, audience or scope | a token of another tenant |

Also prove these:

- A valid token whose account became suspended or inactive is refused on its next request. A token that keeps working means the status came from the token, not the store.
- A user removed from a group, or whose role changed, loses that access on the next request.
- Session cookies carry the flags the contract names (usually `HttpOnly`, `Secure`, `SameSite`), the right `Path` and no unexpected `Domain`. Test them in production mode: development settings often relax them.
- No response body carries a token, unless the contract says the API returns bearer tokens.
- On one-time codes (SMS, email, authenticator):
  - a wrong, expired or already used code, or another account's code, is refused;
  - brute force gets 429 on each limit the contract names;
  - an unknown account gets the same answer as a known one, unless the contract says otherwise;
  - no code appears in a URL.

## 4. Access control

**Function level.** Run each action against each role the contract lists, including the roles that are close to allowed. A tenant, partner or organisation sees only its own data.

**Mass assignment.** Add `id`, `status`, `amount`, `role`, `userId`, `ownerId`, `tenantId`, `isAdmin`, `createdAt` and nested relations to every write body.

- They are ignored or refused, as the schema says: a schema that passes unknown keys through is a finding.
- Assert the mock never received them.

**Exposure.** A response holds only the fields of its response schema:

- no internal id, password hash, authenticator secret or refresh token;
- no other person's email or phone.

## 5. Injection

When repositories or data clients are mocked, no payload reaches the store. Prove what the boundary can prove, and say in your report what only a real database or service would show.

**SQL and other query languages (SOQL, SOSL, a search engine's syntax).** Send these in every string field and parameter:

- `"' OR '1'='1"`, `"'; DROP TABLE users; --"`, `"1 UNION SELECT password FROM users"`, `"' OR Name != '"`;
- `"%"`, `"_"` and `"\\"` in search terms. A search for `%` must not match everything.

A strict field answers 400. A free-text field reaches the mock unchanged as a value, and the answer is never a 500.

Where a repository builds a query from request values, its own spec asserts two things:

- the query text contains no request value;
- the values arrive as bound parameters, or escaped by the client library's own function.

`sql/raw-interpolation` warns about query text built from strings; treat each one on your route as a lead.

**Templates.** Where a template engine builds emails, documents or pages, a name such as `"<%= 7 * 7 %>"`, `"{{7*7}}"`, `"<script>alert(1)</script>"` or `"<img src=x onerror=alert(1)>"` must come out as text. Assert what the faked mail or document client received. Data passed to a raw, unescaped tag is a finding.

**Headers and logs.** `"x\r\nSet-Cookie: a=b"` in anything that ends up in a header (a file name in `Content-Disposition`, a redirect) or in a log line.

**Prototype pollution.** Send `__proto__` and `constructor.prototype` keys in JSON. Fastify refuses them by default; Express doesn't. Either way, the answer is a 400 or no effect at all.

**Outbound calls (SSRF).** In any field that holds a URL, try `http://169.254.169.254/`, `http://localhost:5432`, `file:///etc/passwd`, `gopher://` and a redirect to them: refused. Identifiers sent to an outside API are validated strictly, so `"../"`, `"?"` and `"#"` never reach the outbound URL.

**Unsafe provider answers.** Fake each outside service answering:

- missing fields, wrong types, a huge body, HTML or script in names;
- a 5xx, a timeout.

No crash, nothing half written, and nothing stored that renders as HTML.

## 6. Files

**Uploads**, on routes that accept files:

- **Type by content.** The type is decided by the content (magic bytes), not by the name or the declared `Content-Type`. HTML, SVG with a script, or an executable named `invoice.pdf` is refused.
- **Bad names.** Double extensions (`receipt.pdf.exe`), an empty file, over the size limit (413), more files than allowed.
- **Hostile file names.** `../../etc/passwd`, `..\\..\\x`, a null byte, CRLF, emoji, 300 characters, `CON`, a leading dot, a right-to-left override (`"invoice\u202Efdp.exe"`). The storage key is generated by the server, and the faked storage receives that key, never the client's name.
- **Archives and XML**, only if they are parsed. Archives: a zip bomb and paths that climb out. XML: external entities, and nested entities that expand ("billion laughs").
- **CSV imports.** Cells starting with `=`, `+`, `-`, `@`, a tab or a carriage return stay data. Exported again, they are neutralized.

**Downloads:**

- someone else's file gets the guard's refusal;
- `Content-Disposition: attachment` with a cleaned name (`filename*` for unicode);
- `X-Content-Type-Options: nosniff`, and the stored type, not one guessed from the name.

## 7. Protocol and abuse

- **Methods and paths.** Unsupported methods, `HEAD`, a trailing slash, a different case, URL-encoded and double-encoded ids. You get a 404 or the normal answer, never a bypass. `X-HTTP-Method-Override` changes nothing.
- **Bodies.**
  - JSON sent as `text/plain` or as a form: 415 or 400.
  - Malformed JSON, or an empty body with a JSON content type: 400.
  - Over the body limit: 413.
  - Duplicate keys: the result is the documented one.
- **Origins.** Where the contract refuses cross-origin writes, a write with `Origin: https://evil.example` or `Sec-Fetch-Site: cross-site` is refused, even on an unknown path.
- **CORS.** A preflight from a foreign origin gets no `Access-Control-Allow-Origin`. With credentials, the real origin gets exactly itself, never `*`.
- **Limits.** Repeat a rate-limited request past its limit: 429. Rotating `X-Forwarded-For` must not reset a per-IP limit, unless only the real proxy is trusted.
- **Errors.** Make a mock throw with sensitive text (`"duplicate key ... password ..."`). The answer is generic and contains none of it.

## 8. Money and other irreversible effects

- **Double submits.**
  - The same request twice in a row, and twice at once with `Promise.all`, has one effect.
  - Simulate the atomic claim: the mock claims 1 row, then 0.
  - The second call gets the documented answer, and the provider fake is called once.
- **A failure after the effect happened.** Make the provider fail after the claim. The state stays readable, and nothing retries.
- **Webhooks:**
  - a forged or missing signature is refused;
  - a replayed event id is processed once;
  - a stale timestamp is refused;
  - events out of order give the documented answer.
- **Amounts.** Negative, zero, below the smallest unit, above the balance, the wrong currency, a role that may not move money that way. You get a 400 or the business refusal, and the balance is unchanged.
- **Steps out of order.** Confirming what isn't pending, cancelling what is done, or replaying a step that already succeeded gives the documented answer, and the state is unchanged.

## Shared helpers

Keep the reusable parts in the test-helper folder the project names (`harness-facts testing`):

- **hostile values**, by kind, from section 1;
- **forged and misused tokens**, from section 3, built from the app's real token settings;
- **hostile files**, from section 6;
- **one test app** built like the real bootstrap, from section 0.

Reuse them and extend them; don't copy them into each spec. Follow the project's lint rules there too.
