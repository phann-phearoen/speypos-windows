# Subscription access control (as built)

Scope: Android shell and PWA. The wire format is in
[subscription-cloud-api-contract.md](./subscription-cloud-api-contract.md).

## 1. Design

| Topic | Decision |
| --- | --- |
| Credential | Reuses the Cloud Sync `api_key`; there is no activation key. |
| Source of truth | The cloud computes status and deadlines; the POS stores them and compares dates. |
| Transport | `POST /pos/handshake` returns `data.subscription`. |
| Storage | Read-only on the POS: no bridge setter, not exported, not touched by import. |
| Renewal | Background worker, no admin session, only when due. |
| Kill switch | Slow by design: a suspension applies at the next check. |
| Restriction | Blocks new business only; closing, reporting, sync and export always work. |
| Not covered | Patched APKs, browser-only PWA builds, per-device seat limits. |

## 2. Components

- `SubscriptionStatus.kt`: `SubscriptionSnapshot` (parse + validate the response),
  `SubscriptionPolicy.evaluate`, and constants: first-launch grace 14 days, clock tolerance
  10 minutes.
- `SubscriptionStore.kt`: its own prefs file `speypos_subscription`, separate from
  `NativeConfigStore` prefs, so export cannot leak it and import (`editor.clear()`) cannot reset
  it. It holds the snapshot, `store_id`, `install_id`, `first_launch_at`, `latest_trusted_time`,
  check bookkeeping (`last_checked_at`, `last_check_error`, `retry_at`, `failure_count`) and
  clock data (section 5).
- `CloudHandshakeClient.kt`: shared handshake transport and parser. It sends `client`
  (`app_version`, `app_version_code` from `BuildConfig`, `install_id`, UTC `device_time`).
- `SubscriptionWorker.kt`: calls `NativeConfigStore.refreshSubscriptionIfDue(force)`. Handled
  failures return `Result.success()`; retry timing comes from `retry_at`, not WorkManager
  backoff.
- `NativeConfigStore`: `getSubscriptionStatus()`, `refreshSubscriptionIfDue()`,
  `enqueueSubscriptionCheck()`, and enforcement.
- Bridge (mirrored in `nativeBridge.ts`): `getSubscriptionStatus()`, which returns
  `access_state`, `subscription`, `store_id`, `first_launch_at`, `trial_ends_at`,
  `effective_now`, `clock_rollback_detected`, `clock_ahead_detected`, `last_checked_at` and
  `last_check_error`; and `triggerSubscriptionCheck()`.

## 3. Renewal checks

| Trigger | Work |
| --- | --- |
| App start | `speypos-subscription-startup` (one-time, REPLACE, 5 s delay, network required). |
| Periodic | `speypos-subscription-periodic` (15 minutes, network required). |
| "Check now" in Settings | `speypos-subscription-manual-check` (KEEP, forced, no admin). |
| Admin saves Cloud Sync | The existing admin handshake also saves the subscription. |

- A check is due when: there's no snapshot yet; `effective_now >= next_check_at`; or, once per
  boot, there's no reference time (section 5). A pending `retry_at` postpones these. A check also
  runs regardless when the configured Cloud Sync `store_id` differs from the saved one.
- On success, the snapshot is replaced (a different `store_id` replaces it; nothing is merged),
  `latest_trusted_time` is set to `server_time`, and the failure state is cleared.
- On failure (offline, 401/403/429/5xx, invalid or malformed response): the last good state is
  kept and deadlines don't move. `last_check_error` is set, and the retry waits 1, 2 and 4 h,
  then 6 h for later failures.
- HTTP 409 `SUBSCRIPTION_NOT_CONFIGURED`: counts as a failed renewal. Any earlier snapshot is
  kept; without one, first-launch grace or restriction applies.
- The background path writes only to `SubscriptionStore`. It never changes Cloud Sync settings
  or the upload queue.
- No API key: no network call.

## 4. Access states

`SubscriptionPolicy.evaluate` runs on every status read, using `effective_now` (section 5).
The snapshot applies only when its `store_id` matches the configured Cloud Sync `store_id`.

| State | Condition |
| --- | --- |
| `unlinked_trial` | No snapshot, no linked `store_id`, and less than 14 days since `first_launch_at`. |
| `active` | Before `paid_until` with status `active`; a canceled subscription is active only before `cancel_effective_at`. |
| `grace` | Status `grace`, or `paid_until` has passed (for example while offline), and still before `grace_until`. |
| `restricted` | Status `suspended`; or `grace_until` (or `cancel_effective_at` when canceled) reached; or the trial expired; or a linked `store_id` with no snapshot. |

Enforcement is native: `openBusinessDay`, `openShift` and order creation throw
`SUBSCRIPTION_RESTRICTED: <message>`. The message is the operator's text for a manual suspension,
otherwise a generic one. Everything else is allowed: editing and voiding orders in an open shift,
closing shifts and days, reports, Telegram, cloud upload, export, settings and Check now. Data is
never hidden or deleted.

## 5. Clock protection

- **Trusted time:** a successful check sets `latest_trusted_time = server_time` (it may go down).
  Between checks, it only rises, to the reference time, the device clock and the newest business
  record. `effective_now = max(device_now, latest_trusted_time)`.
- **Reference time** (independent of the device clock):
  - the uptime anchor (`server_time`, `elapsedRealtime`, `BOOT_COUNT`), valid for the same boot;
  - otherwise the OS network time, `SystemClock.currentNetworkTimeClock()`.
- **Forward jumps:** while a reference exists, device and record times more than 10 minutes ahead
  of it are ignored, so they can't trigger expiry. Records already dated more than 10 minutes after
  `server_time` at a check are ignored until a newer record exists.
- **`clock_rollback_detected`:** the device is more than 10 minutes behind the trusted or
  reference time. Decisions still use `effective_now`.
- **`clock_ahead_detected`** (shown only when no rollback is flagged):
  - with a reference: compared live;
  - otherwise: the offset saved at the last check, or the last live comparison.
- **Known gap:** after a reboot with no network yet, before NTP sync (about 1–2 minutes online)
  or a successful check, the device clock is trusted. A large forward jump may briefly show
  grace, and the ahead warning appears once a reference exists.

## 6. PWA

- `SubscriptionProvider` re-reads the status at startup, on resume, every 30 s while visible, and
  after Check now. Check now polls until `last_checked_at` changes.
- **Settings → Subscription** (`SubscriptionSettingsCard`) shows Status, Plan and Valid until, and
  has a Check now button.
  - Valid until is `trial_ends_at` in trial; `cancel_effective_at ?? paid_until` when active;
    `grace_until` in grace; hidden when restricted.
  - Deadlines are exclusive, so the card shows the last valid day.
  - It shows a renewal warning when `paid_until` is within 3 days or a cancellation is scheduled
    (`lib/subscriptionNotices.ts`).
- **Grace popup** (`SubscriptionGraceDialog`): shows the countdown, Check now and Ignore.
  - It appears once per app session (`sessionStorage` key
    `speypos.subscription.graceDialogDismissed`).
  - Its styling escalates within 48 h of `grace_until`.
- **Global banner** (`SubscriptionBanner`) appears only for `unlinked_trial`, `restricted`, either
  clock flag, or `SUBSCRIPTION_NOT_CONFIGURED`. Renewal-soon and grace never use it.
- **Text:**
  - Reasons `overdue`, `manual`, `canceled` and `paused` are localized (English and Khmer).
    Unknown reasons get a generic message.
  - The operator message is rendered as plain text.
- **Touch-only:** no hover styles.

## 7. Logging

- When the state changes, the app adds a breadcrumb `SUBSCRIPTION: state=<state>`.
- Network logs go through `SecretRedactor`, and the API key is never logged.

## 8. Testing notes

- Unit tests:
  - Android: `SubscriptionStatusTest` and `NativeConfigStoreTest` (injects an in-memory
    `SubscriptionStore`). Run `./gradlew :app:testDebugUnitTest -x syncWebAssets`.
  - PWA: run `npx vitest run` in `speypos-pwa`, covering the subscription components, context and
    compatibility tests.
- Device clock tests:
  - Turn off automatic time with `settings put global auto_time 0`, then set the clock with
    `cmd alarm set-time <ms>`.
  - To simulate a reboot without losing wireless adb, change `anchor_boot_count` in
    `speypos_subscription.xml`, using `run-as`.
  - Restore with `auto_time 1`.
