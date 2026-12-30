# The backend lane

_Starting point: replace every line in italics with what is true in this repository. /harness:init does this from the code and your answers._

## Where each layer lives

| Layer | Where |
|---|---|
| Controller | _path_ |
| App service | _path_ |
| Use case | _path_ |
| Domain service | _path_ |
| Repository or data client | _path_ |
| Request and response schemas | _path_ |

## Conventions of this codebase

- _Base classes that services and repositories extend, if any._
- _Who opens the transaction or unit of work._
- _How expected failures are returned and turned into HTTP errors._
- _How requests are validated and responses serialized._
- _Logging rules: what must never be logged._
- _Irreversible effects (money, messages): how repeats and failures are handled._

## The core, where unit specs are mandatory

_The files `coreUnitSpecs` names in architecture.config.json, in plain words._

## Gate

_What `harness-gate backend` runs._
