# Security contract

_Starting point: replace every line in italics with what is true in this repository. /harness:init does this from the code and your answers._

## Status codes

| Case | Expected |
|---|---|
| No valid session | _status, and what the client does_ |
| Authenticated but not allowed | _status_ |
| Someone else's resource | _status; never the data_ |

## Sessions

- _Where the credential lives (cookies with their flags, or bearer tokens), who issues it, and its lifetime._
- _Logout, refresh and revocation._
- _CORS and cross-origin rules; rate limits._

## Authorization

- _The guards every route has, and how a route becomes public._
- _The roles, and what each may do._
- _Tenant or ownership scoping._

## Data and irreversible effects

- _What must never appear in a URL, a log or a response._
- _Public ids against internal ids._
- _Money or messages: idempotency, no retry._

## Surfaces worth attacking here

- _Templates, files, outside services, query languages._

## For an API behind a gateway and an identity provider

- _Which token the API accepts (issuer, audience, scopes), and what the gateway checks before the request arrives._
- _What is trusted from the gateway's headers, and what must be checked again._
- _The outside system's query language: how values are escaped or bound before they reach it._
