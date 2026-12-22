# Klar Security Policy

## Reporting
Report vulnerabilities privately to the security contact configured for the deployment. Do not publish credentials, personal data, exploit payloads, or user records. Include the affected commit, impact, and safe reproduction details where possible. Do not test against production systems or real user accounts without explicit written authorization.

## Secrets
Secrets must be supplied by the deployment secret manager. Never commit `.env`, API keys, service-account JSON, private keys, or production credentials. If a secret is exposed, revoke or rotate it promptly; removing it from the current file alone is insufficient.

## External reviewers

The repository is public, so published source can be viewed, cloned and forked without an invitation. Read-only access does not prevent copying. External reviewers must not receive repository write access, credentials, cloud permissions, production/staging access or real user data for an initial independent review. The review scope, exact commit and deliverable must be agreed in advance.

See [External Reviewer & Project Protection Policy](docs/EXTERNAL_REVIEWER_SECURITY_POLICY.md) for access levels, reviewer boundaries, IP/confidentiality considerations, supply-chain controls, review evidence and offboarding. The [GitHub Security Posture Audit](docs/GITHUB_SECURITY_POSTURE_2026-12-19.md) records the verified repository configuration and controls that remain unverified. These documents do not grant access or production approval.

## Release gates
Production releases require dependency installation from the lockfile, secret scanning, type checking, unit tests, Firebase Rules tests, production build, and browser E2E tests. A prior commit's successful checks do not certify a later commit; evidence must match the exact release candidate SHA.

## Authorization
Server-side authorization is mandatory. Client-supplied user IDs are never trusted for ownership decisions.

## Project release authority

`productionApproved=false`; production remains **NO-GO** unless the project owner explicitly changes that decision after all applicable gates are satisfied. Security review findings are not release approval.
