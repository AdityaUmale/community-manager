---
title: Security
path: /docs/security
---

# Security

## Compliance

- **SOC 2 Type II.** Hopper completed its first SOC 2 Type II audit in March 2026. Team and Enterprise customers can request the report under NDA from security@hopper.dev.
- **GDPR.** A Data Processing Agreement (DPA) is available on all paid plans. Request it from **Settings → Billing → Legal** or email support@hopper.dev. For EU data residency, use the [`eu-west` region](/docs/regions).
- Hopper runs on AWS. The current list of subprocessors is at https://hopper.dev/legal/subprocessors.

## Encryption

- **In transit:** all API, worker and dashboard traffic uses TLS 1.2 or later. Plain HTTP is refused.
- **At rest:** payloads, results, logs and backups are encrypted with AES-256.
- **Push requests** to your endpoints are signed with HMAC-SHA256, so you can verify they came from Hopper.

## End-to-end payload encryption

If Hopper must never see a payload, encrypt it in the SDK before it leaves your servers:

```ts
const hopper = new Hopper({
  apiKey: process.env.HOPPER_API_KEY,
  encryption: { key: process.env.HOPPER_ENCRYPTION_KEY }, // 32-byte key, base64
});
```

```python
hopper = Hopper(encryption_key=os.environ["HOPPER_ENCRYPTION_KEY"])
```

Payloads and results are encrypted with AES-256-GCM. Producers and workers must share the key. The dashboard shows *encrypted* instead of the payload, and **Edit & replay** isn't available for these jobs. Concurrency keys, rate-limit keys and idempotency keys are **not** encrypted, so don't put personal data in them.

To rotate the key, pass the new key as `key` and the old one in `previousKeys`; workers can then read jobs encrypted with either.

## Access control

- [Roles](/docs/account/team-members): Owner, Admin, Developer, Viewer.
- Two-factor authentication (TOTP or passkeys) for all users. Owners and Admins can require 2FA for the whole organization.
- [SAML single sign-on and SCIM](/docs/account/sso) on Enterprise.
- [Audit logs](/docs/account/sso#audit-logs) on Enterprise.

## API keys

Keys are stored hashed and shown only once. Use `enqueue`-scoped keys where workers aren't needed. See [API keys](/docs/account/api-keys).

## Data deletion

Runs, payloads and logs are deleted automatically when they pass your plan's retention. Deleting a project deletes all its data within 30 days, including backups.

## Reporting a vulnerability

Email security@hopper.dev. We respond within 2 business days and don't take legal action against good-faith research. Please don't test against other customers' data or run denial-of-service tests.
