# Access Control Specification (Admin and Staff)

## 1. Purpose
This document defines the current access control model for the two existing roles:
- Admin
- Staff

It describes enforcement at two layers:
- Data level (server-side authorization and mutation rules)
- UI level (navigation, visibility, and interaction constraints)

## 2. Role Definitions
### 2.1 Admin
Admin users can:
- Manage configuration and master data.
- Manage staff records.
- Perform privileged history mutations (subject to immutable-history rules).
- Authorize staff for selected sensitive actions using one-time approval.

### 2.2 Staff
Staff users can:
- Operate POS workflows.
- Access non-sensitive read surfaces required for normal operation.
- Perform selected sensitive actions only with one-time admin approval.

## 3. Data-Level Access Control

## 3.1 Enforcement Principles
- Authorization is enforced on the server, not only in UI.
- Server checks role for protected write operations.
- Sensitive actions use defense-in-depth checks on resource state.
- Finalized history cannot be mutated.

## 3.2 Public Read vs Restricted Write
Current policy intentionally allows selected read endpoints for all sessions so operational screens can initialize before admin session context exists.

Example policy pattern:
- Staff directory reads: open
- Staff directory writes (create, update, delete): admin-only

## 3.3 Admin-Only Data Mutation Areas
Admin role is required for mutation endpoints in these categories:
- Staff management
- Menu and category configuration
- Cup size and topping/customization definitions
- Mapping tables for menu relationships
- Media and upload management
- Store and settings changes
- Manual sync trigger operations
- TOTP enrollment and enrollment-status access

General policy shape:
- Read operations are often broader.
- Create/Update/Delete and system-changing actions are admin-only.

## 3.4 Sensitive Mutation: Order Void
Order voiding is controlled by both role and resource-state constraints.

Resource-state constraints (always required):
- Order must exist.
- Order must be completed.
- Order must not already be voided.
- Order must belong to an open shift (closed-shift history is immutable).

Role path:
- Admin: may void directly, still subject to all resource-state constraints.
- Staff: must present a valid one-time admin authorization grant for the exact order.

## 3.5 One-Time Admin Authorization (TOTP-backed)
For staff-initiated sensitive actions:
- Staff requests authorization using an admin one-time code.
- Server verifies admin identity, enrollment state, code validity, and target resource validity.
- Server mints a short-lived, resource-scoped, single-use grant.
- Grant is consumed when action succeeds.

Security characteristics:
- Replay protection per admin code timestep.
- Short TTL for grants.
- Rate limiting on verification attempts.
- Authorization cannot bypass immutable-history checks.

## 3.6 Enrollment Security for Admin Codes
Admin authenticator enrollment requires:
- Admin role check.
- Password re-confirmation for the exact admin account being enrolled.

This prevents role-only escalation where one admin session could silently rotate another admin account’s authenticator secret.

## 4. UI-Level Access Control

## 4.1 Session and Role State
UI stores authenticated staff identity and role in local auth state.
Derived flags:
- Authenticated vs unauthenticated
- Admin vs non-admin

These flags drive route redirects, tab visibility, and disabled editing surfaces.

## 4.2 Route-Level Gating
- Unauthenticated users are redirected away from admin area to login.
- Any authenticated staff can enter admin shell.
- Inside admin shell, role controls which pages are visible/reachable.

## 4.3 Navigation-Level Gating
- Staff management tab is shown only to admin users.
- Non-admin users are routed to a non-staff admin page by default.

## 4.4 Page-Level and Action-Level Gating
UI uses one or both of these patterns:
- Hard block: redirect non-admin away from sensitive pages.
- Soft block: keep page readable but disable mutating controls for non-admin users.

Typical examples:
- Staff data page: admin-only view.
- Configuration pages: controls disabled for non-admin users.

## 4.5 Void UX Role Split
For completed orders in open shifts:
- Admin sees direct void flow.
- Staff sees additional required fields for authorizing admin and 6-digit code.

For closed-shift orders:
- Void action is hidden/disabled in UI.
- Server still enforces closed-shift rejection as final authority.

## 5. Consistency Rules Between UI and Data Layer
- UI restrictions are usability guidance, not security boundary.
- Server validation is the source of truth for authorization decisions.
- Any action blocked in UI must also be blocked server-side.
- Server may reject requests that UI attempted, and UI must surface clear errors.

## 6. Current Access Matrix (Summary)

### 6.1 Staff Records
- Read list/detail: all roles
- Create/Update/Delete: admin only

### 6.2 Catalog and Config Data
- Read: all roles where needed for operations
- Mutations: admin only

### 6.3 Order History Void
- Admin: allowed only for completed orders in open shifts
- Staff: same resource rules, plus one-time admin authorization grant

### 6.4 TOTP Administration
- Enroll/Re-enroll authenticator: admin with password re-confirmation
- Check enrollment status: admin
- Verify one-time approval for staff sensitive action: available for staff flow, with verification limits and resource validation

## 7. Known Trust Assumption
Current model assumes the role context propagated by the signed-in client session is trustworthy enough to classify requests as admin or staff.

Because of this, sensitive flows include extra checks (resource validation, one-time grants, replay prevention, immutable-history rules) to reduce abuse impact if client-side intent is manipulated.

## 8. Non-Negotiable Safety Rules
- Closed-shift history is immutable.
- Only completed orders are voidable.
- Staff cannot perform sensitive history mutations without explicit one-time admin approval.
- Admin-sensitive setup operations require stronger proof than role alone where applicable.

## 9. Future Hardening Directions
- Strengthen server-side identity binding beyond role propagation.
- Expand policy definitions into centralized, explicit permission maps.
- Add audit dashboards for grant issuance/consumption and denied attempts.
- Add per-actor and per-origin throttling dimensions for authorization verification.
