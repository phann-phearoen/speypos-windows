# TOTP Authorization Specification

## 1. Purpose
This specification defines a one-time authorization mechanism that allows a non-admin staff member to perform a sensitive history mutation (currently: voiding a completed order) only when explicitly approved by an admin via a time-based one-time password (TOTP).

The design goals are:
- Preserve strict role boundaries for sensitive mutations.
- Allow remote or off-site admin approval without permanent privilege escalation.
- Ensure one-time, resource-scoped authorization with auditability.
- Prevent mutation of finalized shift history.

## 2. Scope
In scope:
- Admin authenticator enrollment and re-enrollment.
- Staff request flow for one-time admin authorization.
- Resource-scoped grant creation and consumption.
- Void-order enforcement using role + grant checks.
- Shift-closed cutoff for history mutations.

Out of scope:
- Permanent privilege model redesign.
- Full identity/session architecture redesign.
- Non-void sensitive actions (design is extensible, but not activated here).

## 3. Roles and Access Model
### 3.1 Admin
- Can void eligible orders directly.
- Can enroll/re-enroll their authenticator secret.
- Can view TOTP enrollment status.

### 3.2 Staff
- Cannot void sensitive history directly.
- Must obtain a one-time admin authorization to void an eligible order.

## 4. Core Concepts
### 4.1 Authenticator Secret
Each admin has an individual TOTP secret.
- Stored encrypted at rest.
- Never retrievable in plain form after enrollment response.
- Re-enrollment replaces previous secret and invalidates prior authenticator linkage.

### 4.2 One-Time Authorization Grant
A grant records a verified admin approval for one action on one resource.
Grant characteristics:
- Action-scoped (example: `order.void`).
- Resource-scoped (`resource_type`, `resource_id`).
- Time-limited (short TTL).
- Single-use (consumed when mutation succeeds).
- Replay-protected (a TOTP step for a given admin can only be used once).

### 4.3 Finalized Shift Boundary
A closed shift is deterministic/finalized history.
- No void mutation is allowed for orders belonging to a closed shift.
- This applies to both admin direct path and staff+grant path.

## 5. Data Model (Platform-Neutral)
### 5.1 Admin TOTP Secret Record
Fields:
- `staff_id` (admin identifier)
- `secret_encrypted`
- `enrolled_at`
- `updated_at`

Rules:
- One current record per admin.
- Re-enrollment overwrites secret.

### 5.2 Authorization Grant Record
Fields:
- `id`
- `action`
- `resource_type`
- `resource_id`
- `admin_staff_id` (authorizing admin)
- `requested_by_staff_id` (requesting staff)
- `code_step` (matched TOTP timestep)
- `reason` (optional)
- `created_at`
- `consumed_at` (nullable)

Rules:
- Unique `(admin_staff_id, code_step)` to prevent code replay.
- Grant is valid only when unconsumed and within TTL.

### 5.3 Secret Material Store
Internal secret-key storage for encryption key material.
- Must not be exposed through any user-facing settings/read endpoints.

### 5.4 Order Authorization Attribution
Order mutation metadata includes:
- `voided_by` (actor who executed mutation)
- `authorized_by` (admin whose code authorized staff action, nullable for admin-direct flows)

## 6. API Behavior (Conceptual)

## 6.1 Enroll Authenticator
`POST /totp/enroll`

Input:
- `staff_id`
- `password` (admin password confirmation)

Behavior:
1. Validate required fields.
2. Validate target staff exists and is admin.
3. Verify password for that exact admin identity.
4. Generate new TOTP secret.
5. Encrypt and store secret.
6. Return one-time enrollment payload:
   - `otpauth_url`
   - `qr_data_url`
   - `secret` (manual entry fallback)

Security rule:
- Enrollment requires identity proof for the same admin account; role-only checks are insufficient.

## 6.2 TOTP Status
`GET /totp/status/:staffId`

Output:
- `enrolled`
- `enrolled_at`

Note:
- Returns status only, never secret.

## 6.3 Verify One-Time Authorization
`POST /totp/verify`

Input:
- `admin_staff_id`
- `code`
- `action`
- `resource_type`
- `resource_id`
- `requested_by_staff_id`
- `reason` (optional)

Behavior:
1. Validate required fields.
2. Validate authorizing admin exists, active, and enrolled.
3. Verify TOTP code (with bounded clock drift window).
4. Validate target resource is actionable for requested action.
   - For `order.void`: order exists, order is completed, shift is not closed.
5. Reject if `(admin_staff_id, code_step)` was already used.
6. Create unconsumed grant.
7. Return granted response with expiration timestamp.

Rate limiting:
- Verification attempts are rate-limited to reduce brute-force risk.

## 6.4 Void Order
`PATCH /orders/:id/void`

Input:
- `void_reason`
- `void_note` (optional)
- `voided_by`

Behavior:
1. Validate reason.
2. Validate order exists.
3. Reject if already voided.
4. Reject if order not completed.
5. Reject if order belongs to a closed shift.
6. Authorization branch:
   - Admin path: proceed directly.
   - Staff path: require matching unconsumed, unexpired grant for `order.void` and this exact order id.
7. Consume grant when used.
8. Apply void mutation and save metadata (`voided_by`, `authorized_by` as relevant).

## 7. UI/UX Requirements

### 7.1 Admin Enrollment UX
- Admin can open authenticator setup for own account.
- Require password confirmation before enrollment/re-enrollment.
- Show QR and manual secret exactly once per enrollment response.
- Clearly warn that re-enrollment invalidates prior authenticator setup.

### 7.2 Void Action UX
- Show Void action only when order is completed and shift is not closed.
- Admin flow: direct submit.
- Staff flow:
  - Select authorizing admin.
  - Enter 6-digit TOTP code.
  - Verify authorization, then execute void.

### 7.3 Error Visibility
User-facing errors should be explicit for:
- Invalid/expired code.
- Code already used.
- Resource not found.
- Resource not in voidable state.
- Shift closed/finalized.
- Rate limit exceeded.

## 8. Security Requirements
- TOTP secrets encrypted at rest.
- Encryption master key stored in non-public internal secret store.
- Enrollment requires password proof for exact target admin identity.
- Replay prevention via unique admin+timestep constraint.
- Grants are resource-scoped and single-use.
- Grants expire after short TTL.
- Verify endpoint rate-limited.
- No mutation of closed-shift order history.

## 9. Audit and Traceability
Each authorized mutation should preserve:
- Who requested (`requested_by_staff_id`).
- Which admin authorized (`admin_staff_id` / `authorized_by`).
- What action/resource was approved.
- When grant created and consumed.

This supports incident review, accountability, and operational forensics.

## 10. Deterministic Enforcement Order
For consistent behavior and messaging, enforce checks in this order:
1. Structural input validation.
2. Identity/role validation.
3. TOTP verification.
4. Resource actionability validation.
5. Replay detection.
6. Grant creation/consumption.
7. Mutation execution.

## 11. Current Policy Summary
- Only completed orders are voidable.
- Orders from closed shifts are never voidable.
- Staff can void only with one-time admin authorization grant.
- Admin can void directly, but still cannot bypass shift-closed or non-completed constraints.

## 12. Recommended Future Hardening
- Tighten TOTP status visibility to same-admin or stronger identity proof.
- Add secondary rate-limiter dimensions (requester identity/IP), not only authorizing admin.
- Strengthen identity/session trust model for request-origin guarantees.
