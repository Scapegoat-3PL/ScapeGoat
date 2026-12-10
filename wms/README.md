# Scapegoat WMS — foundation milestone

Development branch based on feature/warehouse-command-center. Do not merge/deploy to production without release approval. The existing dashboard and Capacitor adapter remain the base application.

## Implemented
- Post-login Sales/WMS workspace selector. Sales retains the existing application cards and routes.
- WMS entitlement lookup, navigation, control tower, customer/facility/location/SKU creation, balances and recent immutable adjustment ledger.
- Separate warehouse-scoped membership: admin, operator (read-only until task operations are implemented), viewer.
- Private schema and explicitly granted authenticated RPC; tenant-scoped foreign keys; no direct client table permissions; atomic signed adjustments, retry idempotency by request UUID, nonnegative balance guard.
- All operational modules beyond foundation are marked planned, not functional.

## Staging runbook
1. Provision a disposable staging Supabase project (or isolated local Supabase stack); do not use production or the inactive backup. Set dashboard API URL and publishable key to staging values, and adjust the native adapter's CSP connect-src and recovery URL if building an APK. Bring over only the existing portal authentication/organization schema and synthetic warehouse fixtures. Never copy real customer records.
2. Apply wms/staging/001_foundation.sql using the staging migration process. Keep sg_wms private; only public.sg_wms_api is exposed via PostgREST. Run database advisors.
3. Run 002_acceptance_test.sql as staging DB administrator; fixtures are rolled back. Provision a synthetic portal organization and explicit WMS membership for a staging user by a privileged admin. No automatic grant for sales users or platform admins.
4. Validate login, workspace switching, sales regression, entitlement denial, CRUD creation, adjustment retry behavior, concurrent updates, native build and real device navigation. A WMS-only login is not yet implemented: current dashboard still loads portal sales overview and warehouse membership before workspace selection.
5. Before production, add WMS-only role provisioning and login, session/revocation checks, pagination, indexing/performance tests, durable client request IDs across reloads, operational audit controls, and independent security/recovery testing. Inventory is whole base units only; no lots, serials, license plates, allocations or unit conversions yet. Do not use this build for actual warehouse operations.

## Verified in this development pass
- Dashboard inline JavaScript parsed successfully.
- Migration and rollback-only acceptance suite passed in a disposable network-isolated PostgreSQL 16 container on Hostinger with a minimal auth.uid() test stub. Container was removed on exit.
- Checks covered cross-tenant denial, admin master creation, duplicate adjustment replay, rejection of negative stock, unchanged stock after failed adjustment, viewer write denial and direct-table access denial.
- Not tested against actual Supabase Auth/PostgREST or a running web/mobile build; no new database, production changes, public URL or APK deployed.

## Inbound milestone
Apply 003_inbound.sql after foundation; run 004_inbound_acceptance.sql after the foundation acceptance suite. Receipt headers (customer, facility, ASN/PO reference, optional appointment), multi-SKU expected lines, partial receiving, unique generated LPN per received lot/quantity, optional lot and expiry, QC holds and release, facility-validated putaway, and admin receipt closure with mandatory shortage reason are implemented. Every successful write creates an immutable-by-client audit event and supports idempotent retry by request UUID. Operator can create receipts, add expected lines, receive, hold and put away; admin alone releases holds and closes receipts; viewer cannot write.
LPN stock is the authoritative record for inbound inventory and is deliberately separate from original untracked adjustment balances. Available state means put away, not yet order-allocatable by an implemented allocation engine. Do not enter received stock as an adjustment. Unified inventory reporting, LPN movements, serial-level tracking, physical dock locations, location capacity/directed selection, barcode label printing, receiving billing events and outbound allocation remain outstanding. The initial milestone handles single-SKU, single-lot LPNs and whole base units; over-receipts are blocked rather than automatically allowed.
Test result: all four staging SQL files ran successfully in a temporary PostgreSQL 16 container with simulated Supabase auth on Hostinger. Validated receipt creation/retry, customer-SKU separation, partial receipt/retry, over-receipt rejection, QC hold enforcement, operator/admin authorization, wrong-facility rejection, putaway, shortage reason, closed receipt blocking, event reconciliation, isolation from untracked stock, cross-tenant access denial, viewer write denial, and foundation regression. JavaScript syntax parsed; no authenticated browser/mobile or real Supabase deployment performed.
