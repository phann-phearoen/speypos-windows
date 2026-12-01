# Cloud API contract: POS subscription status (v1, implemented)

The cloud server (`speypos-analytic`) implements this contract. The POS behavior is in
[subscription-specs.md](./subscription-specs.md). The cloud decides every subscription and billing
question; the POS stores the values it receives and compares dates.

## 1. Endpoint

```
POST {base_url}/pos/handshake          (default base_url: https://speypos-cloud-api.ryong.net)
Content-Type: application/json
X-Api-Key: <store api key>              (the existing per-store Cloud Sync key)
```

- The handshake both links the store and serves as the renewal check; there is no other
  endpoint.
- Client timeouts are 15 s for connecting and 15 s for reading.
- Request body: `{}` or the optional object below. The server accepts unknown fields and uses
  this data only for diagnostics, never for status.

```json
{ "client": { "app_version": "0.1.23", "app_version_code": 23,
              "install_id": "<uuid>", "device_time": "2026-11-19T09:00:03Z" } }
```

## 2. Success (HTTP 200)

The existing fields are unchanged. The POS reads `store_id` from `data.store.id`, then
`data.store_id`, then `data.store_client.id`.

```json
{ "data": {
    "store": { "id": "123" },
    "store_client": { "id": "123", "name": "…", "linked_at": "…", "last_seen_at": "…" },
    "subscription": {
      "schema_version": 1, "status": "active", "reason": null, "message": null,
      "plan_code": "standard", "plan_name": "Standard", "billing_cycle_id": "bc_123",
      "paid_until": "2026-11-30T17:00:00Z", "grace_until": "2026-12-07T17:00:00Z",
      "cancel_effective_at": null,
      "next_check_at": "2026-11-30T17:00:00Z", "server_time": "2026-11-19T09:00:00Z" } },
  "meta": { "request_id": "req_…" } }
```

All fields are required. Only `reason`, `message` and `cancel_effective_at` may be `null`.

| Field | Meaning |
| --- | --- |
| `schema_version` | `1`. Bumped only for breaking changes. |
| `status` | `active`, `grace` or `suspended`. Any other value is a protocol error. |
| `reason` | `overdue`, `manual`, `canceled`, legacy `paused`, or `null`. A scheduled cancellation is `canceled` while still active. The POS ignores unknown values. |
| `message` | The operator's plain-text reason for a manual suspension; otherwise `null`. |
| `plan_code`, `plan_name` | Plan identifier and display name. |
| `billing_cycle_id` | `bc_<id>` of the cycle that determines `paid_until`. |
| `paid_until` | Exclusive end of the paid period (see the billing rules below). It may be in the past. |
| `grace_until` | Exclusive end of grace: `paid_until` plus 7 local calendar days. |
| `cancel_effective_at` | Exclusive end of access for a canceled subscription; never later than `paid_until`. |
| `next_check_at` | The earliest time the POS asks again. |
| `server_time` | The server clock; the POS trusts this time over its own clock. |

**Timestamps:** UTC ISO-8601 instants with `Z`; fractional seconds are optional and other
offsets aren't allowed. Upper bounds are exclusive. Billing boundaries are local midnight in the
store's timezone, converted to UTC by the server, so the POS does no timezone handling.

**Checks the POS runs.** If any check fails, the POS rejects the whole block and keeps its
previous state:
1. all fields are present and typed;
2. `status` is known;
3. `grace_until >= paid_until`;
4. `reason == canceled` exactly when `cancel_effective_at` is non-null, and that date is no later
   than `paid_until`;
5. `next_check_at > server_time`;
6. if `active`, then `server_time < paid_until`;
7. if `grace`, then `server_time < grace_until`.

`suspended` is valid with any dates.

## 3. Status calculation (server)

The first matching rule wins:
1. No plan or billing cycle: HTTP 409.
2. Manual suspension: `suspended`, `manual`, with the message and a null cancellation date.
3. Canceled: `active` until `min(cancel_effective_at, paid_until)`, then `suspended`, `canceled`.
   There's no grace.
4. Legacy paused: `suspended`, `paused`.
5. Before `paid_until`: `active`.
6. Before `grace_until`: `grace`, `overdue`.
7. Otherwise: `suspended`, `overdue`.

Billing rules:
- Cycles are calendar months, due on the 1st (local time).
- `billing_starts_on` is the next 1st if it is at least 7 days after signup, otherwise the 1st
  after that. Earlier time is free.
- `paid_until`:
  - the due date of the oldest unpaid cycle;
  - else the boundary after the latest paid month;
  - before billing starts, `billing_starts_on`.
- Marking a cycle `paid` (also used to waive it) settles it on the next handshake; setting it
  back to unpaid reopens it.
- Grace is a fixed 7 days. There are no per-plan grace periods or extensions.

`next_check_at`:

| Case | Value |
| --- | --- |
| `active` | `paid_until` (or earlier); `cancel_effective_at` when a cancellation is scheduled. |
| `grace` | `min(grace_until, server_time + 6 h)` |
| `suspended` | `server_time + 6 h` |

Payments, suspensions and restores reach the POS only at its next check; this delay is by
design.

## 4. Errors

The response uses the envelope `{"errors":[{"code","message"}],"meta":{"request_id"}}`.

| HTTP | Code | POS handling |
| --- | --- | --- |
| 401 / 403 | Existing auth codes | Failed check; keeps the last good state; backs off. |
| 409 | `SUBSCRIPTION_NOT_CONFIGURED` (exact string) | No subscription and no `store_id`. Keeps any earlier snapshot; otherwise first-launch grace, then restricted. Linking also fails. |
| 429 / 5xx | any | Failed check; backs off. |

- Grace and suspension are always HTTP 200, never 401/403/5xx.
- A 200 response never has a missing or partial `subscription` object.

## 5. Other guarantees

- Ingestion (`/stores/{id}/event_batches…`) accepts uploads for stores in grace or suspended.
- Subscription status never rotates or revokes the API key.
- The handshake may update `last_seen_at` and diagnostics (app version, install ID, status). It
  never changes billing cycles or keys.
- Telegram billing reminders use the same calculation as the handshake.
