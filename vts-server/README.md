# vts-server

A lightweight, in-memory table server for JMeter load tests, modeled on OpenText/Micro Focus
LoadRunner's **Virtual Table Server (VTS)**. It dispenses unique test data and atomic counters
to concurrent test threads over a plain HTTP/JSON API — JMeter has no native VTS protocol
sampler, so an HTTP Request sampler is the integration point.

Everything lives in process memory (`Map`s of tables/rows/counters). There is no database
engine and no disk I/O on the CRUD/next-row/counter hot paths, which is what makes it fast.
Persistence (save/load to JSON or CSV) is available on demand, layered on top.

## Quick start

```bash
cd vts-server
npm install
npm start            # listens on http://localhost:3000 (override with PORT=xxxx)
```

In another terminal:

```bash
npm run smoke         # self-contained curl smoke test, starts/stops its own server
```

## Concepts

- **Table** — a named collection of rows (`{ id, ...fields }`). Columns are advisory metadata,
  not strictly enforced, so extra/missing fields on insert don't fail.
- **Next-row** — `POST /api/tables/:name/next-row` atomically hands out one not-yet-dequeued
  row per call. This is the core VTS behavior: concurrent JMeter threads calling it will never
  receive the same row. Once a table's rows are all dequeued, further calls return `404
  ROWS_EXHAUSTED` (or wrap around if the table was created with `"recycle": true`).
- **Counter** — a named integer with atomic increment/decrement, for generating unique
  sequential ids across threads.
- **Persistence** — optional save/load of a table (or the whole store) to/from a JSON or CSV
  file under `vts-server/data/`.

## API reference

All bodies/responses are JSON. Errors look like `{ "error": { "code": "...", "message": "..." } }`.

| Method | Path | Purpose |
|---|---|---|
| GET | `/health` | Liveness check |
| GET | `/api/status` | Table/counter counts, pid |
| POST | `/api/tables` | Create table `{name, columns[], recycle?}` |
| GET | `/api/tables` | List tables |
| GET | `/api/tables/:name` | Table descriptor (rowCount, remainingCount) |
| PATCH | `/api/tables/:name` | Toggle `{recycle}` |
| DELETE | `/api/tables/:name` | Delete table |
| POST | `/api/tables/:name/rows` | Insert row (body = field map) |
| GET | `/api/tables/:name/rows` | List rows (`?limit&offset&col=value`) |
| GET | `/api/tables/:name/rows/:id` | Get one row |
| PUT | `/api/tables/:name/rows/:id` | Replace row |
| PATCH | `/api/tables/:name/rows/:id` | Merge into row |
| DELETE | `/api/tables/:name/rows/:id` | Delete row |
| POST | `/api/tables/:name/next-row` | **Atomically dequeue the next unused row** |
| POST | `/api/counters` | Create counter `{name, initial?}` |
| GET | `/api/counters` | List counters |
| GET | `/api/counters/:name` | Get counter |
| POST | `/api/counters/:name/increment` | `{by?}` (default 1) |
| POST | `/api/counters/:name/decrement` | `{by?}` (default 1) |
| PUT | `/api/counters/:name` | Set/reset `{value}` |
| DELETE | `/api/counters/:name` | Delete counter |
| POST | `/api/tables/:name/save` | Save table rows to `data/<file>` (`{file, format?}`) |
| POST | `/api/tables/:name/load` | Load rows from `data/<file>` (`{file, format?, mode?}`, mode=replace\|append) |
| POST | `/api/snapshot/save` | Save all tables + counters to one file `{file}` |
| POST | `/api/snapshot/load` | Restore all tables + counters from a snapshot `{file}` |

`file` must be a bare filename (no paths) ending in `.json` or `.csv`, resolved under
`vts-server/data/`.

### Example: seed and dequeue

```bash
curl -X POST localhost:3000/api/tables \
  -H 'Content-Type: application/json' \
  -d '{"name":"users","columns":["username","password"]}'

curl -X POST localhost:3000/api/tables/users/rows \
  -H 'Content-Type: application/json' \
  -d '{"username":"alice","password":"secret1"}'

curl -X POST localhost:3000/api/tables/users/next-row
# => { "row": { "id": 1, "username": "alice", "password": "secret1" }, "remaining": 0 }
```

## Using it from JMeter

Replaces a CSV Data Set Config when you need guaranteed-unique rows across many threads
(and, unlike CSV Data Set Config's "shared mode", across multiple distributed JMeter load
generators, since they all hit one central server over HTTP):

1. Seed the table once (via `curl`/setUp Thread Group, or `POST /api/tables/:name/load`
   pointing at a CSV already placed in `data/`).
2. Add an **HTTP Request Defaults** config element: Server `localhost`, Port `3000`.
3. Per iteration, add an **HTTP Request** sampler: `POST` `/api/tables/users/next-row`, no body.
4. Add a **JSON Extractor** post-processor on that sampler:
   - `$.row.username` → `${vtsUsername}`
   - `$.row.password` → `${vtsPassword}`
   Use `${vtsUsername}`/`${vtsPassword}` in later samplers exactly like CSV Data Set Config
   variables.
5. Optionally add a **Response Assertion** on response code `404` inside an **If Controller**
   to detect `ROWS_EXHAUSTED` and stop/loop the thread — the JMeter-side equivalent of VTS's
   "no more rows" handling.

A working example is included at [`jmeter/vts-next-row-demo.jmx`](jmeter/vts-next-row-demo.jmx):
a setUp Thread Group creates a 3-row table, then 5 concurrent threads call `next-row` — the
first 3 succeed with distinct rows, the last 2 get `404 ROWS_EXHAUSTED`, visible in View
Results Tree. Run `npm start`, then open the `.jmx` in JMeter and hit Start.

## Concurrency model

Node runs request handlers on a single thread. `next-row` and counter increment/decrement are
implemented as plain synchronous `Map`/array operations with **no `await` between reading and
mutating shared state**, so two "simultaneous" HTTP requests can never interleave mid-mutation —
Node cannot switch to another request's callback in the middle of a synchronous function. This
is what gives atomic dequeue/increment semantics without locks. (Persistence routes use `async`
file I/O freely, but only in their own separate endpoints — never inside a next-row/counter
handler.)

## Startup preload / autosave (optional)

- `VTS_PRELOAD="users:users.json,accounts:accounts.csv" npm start` loads those tables from
  `data/` before the server starts accepting requests.
- `VTS_AUTOSAVE=true npm start` writes a full snapshot to `data/autosave.json` on `SIGINT`/`SIGTERM`
  (best-effort, not a durability guarantee).

## Non-goals

No authentication, no TLS, no multi-process/clustered shared state, no pub-sub message board,
no WAL/durability guarantees beyond best-effort save/load, no CORS, no rate limiting, no strict
schema/type enforcement on rows. This is a trusted-network, single-process test tool — the same
trust model real VTS assumes inside a load-test rig.
