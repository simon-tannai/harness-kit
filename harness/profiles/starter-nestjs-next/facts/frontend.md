# The frontend lane

_Starting point: replace every line in italics with what is true in this repository. /harness:init does this from the code and your answers._

## The apps

| App | Model | What the server does | Where data loads |
|---|---|---|---|
| _name_ | _static shell, or server rendering_ | _the shell, headers, a proxy or middleware_ | _in the browser through hooks, or on the server_ |

## Rendering specifics

- _The shape of a page (a thin wrapper, a client component), and any exception._
- _The files that must not exist (a nested layout, a loading file), and why._
- _Where the session lives, and how a page waits for it._
- _The unit of loading (a boundary with its skeleton), the query-keys file, and what each mutation invalidates._
- _How HTML from the API is rendered safely._

## Folders and names

| Level | Where | Examples |
|---|---|---|
| Tokens | _the theme and the design file_ | _names_ |
| Atoms and molecules | _path_ | _the app's Button, Input, Badge_ |
| Shared organisms and templates | _path_ | |
| Pages and their sections | _path_ | |
| Routes | _path_ | |

## Other conventions

- _Where API types come from, and the form and URL-state libraries._
- _Locale strings: the files and the languages._
- _Route rules to update with a new route._
- _The widths, themes and densities screens must be captured in._

## Gate

_What `harness-gate frontend` runs._
