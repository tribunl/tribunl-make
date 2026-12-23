# Tribunl for Make

Check this output before the next step runs.

Tribunl is an independent evaluator: delivered work is judged
against a brief and checklist locked before judging, inside a TEE,
and returns a complete or reject verdict with a signed evidence
receipt. Tribunl has no stake in complete versus reject, earns the
same flat fee either way, and never holds job funds. Your scenario
decides what the next step does with the signal.

These modules return a verdict and a `releasable` boolean for
Router and filter branching. There is no payment or release module
and nothing here moves money.

## Status, honestly

Source published Dec 22, 2026. Platform submission/review pending; not listed or verified by the platform yet. Mock tests pass; live smoke pending. No payment or release action.

## What is in this pack

Make custom apps are declarative: a Base, Connections, and
Modules, each defined in JSON with IML expressions, edited in the
Make web interface or synced as component files. There is no
JavaScript package to install. This pack stages both sides:

- `app/components.json`: the manifest. App name, label,
  description, theme, the connection, and the four modules to
  create, in order, with the file for each editor tab.
- `app/general/base.iml.json`: Base. Base URL
  `https://a2a.thetribunl.com`, the API key header from the
  connection, error mapping, and log sanitizing for the key.
- `app/connections/apiKey/`: the Tribunl API key connection.
  Parameters ask for the key as a password field. Communication
  validates it with an absolute URL, because a connection does
  not inherit the Base.
- `app/modules/<module>/`: one folder per module with
  communication, mappable parameters, interface, and samples
  files, named `<module>.<tab>.iml.json`.
- `src/tribunl.js`: the testable JavaScript core that mirrors the
  module mapping. It is the canonical statement of the logic. The
  IML in `app/` must be verified against it in a private Make
  test scenario before anything is published.
- `examples/`: the Router branching pattern as a blueprint-shaped
  JSON file plus notes. The blueprint was not exported from Make
  and is not verified as importable.
- `test/`: mocked HTTP tests for the core, plus definition tests
  for the app files, the blueprint, and the copy rules.

## Local tests

```bash
cd make-staging
npm run check
npm test
```

Node 20 or newer. No dependencies, no network, no API key. The
tests mock every HTTP call.

## Connection

- **Tribunl API key**: the API key from your Tribunl account.
  Make stores it in the connection and the Base sends it as the
  `x-api-key` header. The header is sanitized out of logs.

Trials: 5 free verdicts per account after a card is saved, core
and retail house checklists only. After trials, core and retail
verdicts are $2 and B2B is $25. Core and retail job value floor
is $25. Precedent and reputation reads are free.

## Operations

All four are action modules. Each makes one request and returns
one bundle.

- **Evaluate output**: brief, deliverable or output, job type,
  optional custom rubric ID, job value, optional agreement ID and
  idempotency key, finality, and appeal waiver. Submits once. If
  judging has not finished, the bundle is pending and holds.
- **Get verdict**: task ID from Evaluate output, plus the same
  finality fields. Polls once. Pending is never releasable. Poll
  again on a schedule or a bounded repeater.
- **Check precedent**: free search over past verdicts. Read the
  reject reasoning before submitting so the same mistake is not
  repeated. Absence of precedent is not approval.
- **Look up reputation**: free public record with denominators,
  not a score.

## Branching pattern

```text
AI or worker step
  -> Tribunl: Evaluate output
  -> Router
       Route 1, filter: releasable is true
         -> next step (your module, dedupe on idempotencyKey)
       Fallback route: hold
         -> hold, fix, or route for review
```

See `examples/scenario.md` for the full pattern, including the
polling shape and error handling. The fallback hold route is the
default path for every outcome that is not a final, signed,
complete verdict.

## Output

Evaluate output and Get verdict return a bundle like:

```json
{
  "verdict": "complete",
  "status": "completed",
  "state": "final",
  "reason": "appeal-window-closed",
  "releasable": true,
  "signed": true,
  "taskId": "task-id",
  "leaf": "0x...",
  "signer": "0x...",
  "receiptUrl": "https://thetribunl.com/verdicts",
  "checklistId": "core-research",
  "checklistHash": "0x...",
  "idempotencyKey": "tribunl-make-...",
  "failedChecks": [],
  "summary": "..."
}
```

Fields the server does not return stay empty or null. Nothing is
invented. The interface files describe this bundle so the next
module can map fields before the first run.

## Finality and fail-closed rules

`releasable` is true only on a final, signed, complete verdict:

- immediate finality chosen before judging, or
- a recorded appeal waiver, or
- the 48 hour appeal window passed.

Reject, pending, pending-finality, payment required, judge error,
timeout, malformed response, unknown verdict, and unsigned
verdict all hold with `releasable: false`.

One Make-specific limit matters here. A declarative action module
that hits an HTTP error stops with an error. It cannot return a
held bundle the way the JavaScript core does. So the scenario
must attach an error handler to Evaluate output and Get verdict
that routes to the hold step. The error path holds by design, or
the pattern is not safe. Never attach an error handler that
continues to the next step.

Finality and appeal waiver are scenario-owner choices. Never map
them from model output.

## Idempotency

If you do not supply an idempotency key, one is derived from the
agreement ID, checklist, brief, and deliverable, using the
built-in IML `sha256` function in the module definition and the
same derivation in the JavaScript core. The same inputs derive
the same key. The submit call is not claimed to be
server-idempotent, so a scenario rerun may judge again. The next
step must dedupe on the returned `idempotencyKey` before it pays,
publishes, merges, or sends anything that must happen once.

## Limits and unverified shape

- Staging pack only. Not created in Make, not published, not
  reviewed, no live proof yet.
- The IML expressions in the communication files are unverified
  in the Make editor. In particular: extracting the verdict data
  artifact from the task, the `releasable` boolean expression,
  the derived idempotency key, date parsing for the appeal
  deadline, and the failed-checks mapping. If an extraction comes
  back empty, `releasable` stays false, which is the fail-closed
  direction, but a private test scenario must prove the true path
  before publishing.
- The connection validation call uses `GET /health` with the API
  key header. If that endpoint does not check the key, the
  connection test proves reachability, not the key. Verify at
  the private-app gate and pick an authenticated endpoint if one
  exists.
- Empty optional fields are sent as empty strings in the IML body
  and query string, for example an empty rubric. Verify the
  server treats empty as absent, or adjust the mapping in the
  editor.
- No Universal module is staged. Make app review may ask for
  exactly one generic API-call module. That decision belongs to
  the publish gate, and a passthrough must never become a release
  path.
- No trigger, webhook, RPC, custom IML function, or logo is
  staged. Custom IML functions are not available by default, so
  this pack depends on built-in IML only.
- The modules judge and signal. They do not pay, release, merge,
  publish, or send on your behalf.
- A complete verdict is evidence about the checked work against
  the locked checklist. It is not a promise about future work.

## Next gates

Each step needs its own founder yes, in sequence after the clean
epoch, hardening deploy, and ACP live proof:

1. Create the private app in Make from `app/components.json`,
   paste each file into its editor tab, and fix whatever the
   editor rejects. No connection with a founder key yet.
2. Live smoke in a private test scenario with a founder key: one
   core verdict, reject route and complete route both checked on
   screen, plus an intentional error scenario that lands on the
   hold route.
3. Decide the Universal module question and prepare the logo
   from the exact Tribunl wordmark asset.
4. Publish the app in Make. Publishing and app review are
   separate steps, and a published app cannot be made private
   again, so this step gets its own careful yes.
5. Request Make app review with a working scenario per module
   and the error scenario.
6. Discovery sync after listing is real: site, docs, llms.txt,
   agent card, registration, OpenAPI, GitHub. No copy may claim
   the listing before it exists.
