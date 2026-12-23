# Example scenario (staging)

Check this output before the next step runs.

This is a branching pattern, not a live scenario. Nothing here has
been created in Make. `scenario-blueprint.json` shows the shape:
worker output, Tribunl Evaluate output, Router, next step on the
releasable route, hold on the fallback route. It was not exported
from Make and is not verified as importable. Module names and the
filter operator spelling must be confirmed when a private app
exists in Make.

## Pattern

```text
AI or worker step
  -> Tribunl: Evaluate output
  -> Router
       Route 1, filter: releasable is true
         -> next step (your module, dedupe on idempotencyKey)
       Fallback route: hold
         -> hold, fix, or route for review
```

Rules that keep the pattern safe:

- Route 1 passes only when `releasable` is exactly true. That is
  a final, signed, complete verdict and nothing else.
- The fallback route is the hold route. Reject, pending,
  pending-finality, unsigned, malformed, and unknown outcomes all
  land there. Make routes are not either-or by default, so the
  fallback route matters: it runs only when no other route passed.
- Attach an error handler to Evaluate output and Get verdict that
  routes to the hold step. A Make action module that hits an HTTP
  error stops with an error instead of returning a held bundle, so
  the error path must hold by design. Never attach an error
  handler that continues to the next step.
- Pending is a hold, not a failure. When `state` is `pending`,
  store the `taskId` and poll later with Get verdict, on a
  schedule or a repeater with a bounded count. When `state` is
  `pending-finality`, the verdict is complete and signed but the
  appeal window is still open. Poll again after `appealDeadline`,
  or accept the hold.
- The next step must dedupe on `idempotencyKey` before it pays,
  publishes, merges, or sends anything that must happen once. A
  scenario rerun may judge again. The submit call is not claimed
  to be server-idempotent.
- Finality and appeal waiver are scenario-owner choices set in
  the module parameters. Never map them from model output.

## Polling shape

Evaluate output submits once. Judging may not finish inside that
one request, so a complete flow usually looks like this:

```text
Evaluate output -> Router
  releasable true        -> next step
  state is pending       -> store taskId, wait, Get verdict, Router again
  anything else          -> hold and fix
```

Bound the polling. A task that never reaches a terminal state
stays held. That is the fail-closed direction.
