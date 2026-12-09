# Scapegoat native mobile release scaffold

The iOS and Android projects bundle the existing dashboard rather than merely loading a remote website. All tenant authorization remains server-side in Supabase. The native browser opens only validated, short-lived original rate-editor links. Invitation and recovery links continue to use the HTTPS web portal; sign in to the mobile app after account activation.

Proposed application ID: `com.scapegoat3pl.commandcenter`. Confirm the owning legal entity and bundle identifier before store registration. No signing certificates, store credentials, or service-role keys are included.

## Reproducible build
Use Node 24, Python 3, Capacitor 9.1.1 and the compatible native SDKs. Run `npm ci` after the lockfile is generated, then `npm run prepareWeb`, `npx cap add android`, `npx cap add ios`, and `npx cap sync`. Do not regenerate native projects after native changes; use sync.

## Release gates
- Complete production n8n cutover and live quote/contract integration.
- Test invitation, recovery, authenticated CRM, pricing, account revocation and session expiry on physical iOS and Android devices. The current app uses memory-only sessions and external HTTPS activation.
- Implement and verify native PDF sharing/printing, secure session persistence, optional biometric reauthentication, and notification opt-in; no secrets in the web bundle.
- Finish security review and MFA; privacy notice, account deletion/request handling and reviewer access; no customer records in reviewer demo account.
- Register the app under the company's Apple Developer and Google Play organization accounts. Configure signing with authorized account access; never store signing keys in Git.
- Build signed artifacts and test via TestFlight and Play internal testing; submit only after release acceptance. Store review and approval are external gates.
- Native scaffolding is a preview, not an approved, signed, or store-published application.