# Warehouse Command Center — release 1

Development route: /dashboard/ (proposed dedicated dashboard subdomain later).
Backend migration warehouse_command_center applied to production Supabase with zero portal members.
No existing lead, quote, or warehouse policies changed. Portal CRM stages are separate from workflow statuses. Only owners can edit the five numeric warehouse settings; managers can read and maintain CRM. All portal requests check current membership against warehouse ID and the canonical Hawk ID. No service-role key is in browser code. User must be explicitly provisioned; no self-registration interface. Session is memory-only.

## Validation
Database transaction tests passed: owner overview, lead detail, settings write/read, stage and note audit, cross-warehouse read denied, invalid lead denied, manager settings denied. Rolled back all test user and business changes; verified zero test users, memberships, CRM and audit rows afterwards. Anonymous function execution denied.
Security advisor reports deliberate default-deny RLS on private portal tables. Review existing project-wide callable functions, exposed schemas, grants and signup configuration before external accounts. No production frontend deployment or authenticated browser test yet.

## Pilot requirements
1. Confirm pilot warehouse and authorized named account(s). Provision Auth accounts via approved invitation/password setup, then associate user UUID with exact warehouse UUID and owner/manager role in sg_portal_private.members using administrative access only. Do not assign roles from unverified email or metadata.
2. Verify existing project-wide API security, login/recovery configuration, and browser integration. Run owner/manager/cross-warehouse tests through deployed HTTP and ensure no unexpected public data access.
3. Deploy dashboard route and add website login navigation only after pilot validation. Keep public signup disabled.
4. Validate monthly estimate definition against existing n8n calculations. Only quote reconciled projected_monthly is included in the monthly and annualized KPIs; intake-only values are visible but excluded. No annualized figure represents actual invoiced revenue.
5. Integrate original generated brief, quote editing and Aria delivery, contract records, automatic status sync, other roles, and weighted pipeline in follow-up releases. Current brief is reconstructed from intake fields; current quote is a structured read-only view, not historical version browsing. No new workflow triggers.
