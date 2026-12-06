---
title: SSO, SCIM and audit logs
path: /docs/account/sso
---

# SSO, SCIM and audit logs

SAML single sign-on, SCIM provisioning and audit logs are available on the **Enterprise plan only**. They are not included in Free, Pro or Team.

## SAML SSO

Hopper supports SAML 2.0 with any compliant identity provider. We have step-by-step guides for:

- Okta
- Microsoft Entra ID (Azure AD)
- Google Workspace
- OneLogin

OpenID Connect (OIDC) SSO isn't supported; use SAML.

### Setup

1. As an Owner or Admin, go to **Settings → Security → Single sign-on**.
2. Copy these values into your identity provider:
   - **ACS URL:** `https://app.hopper.dev/sso/saml/acs`
   - **Entity ID:** `https://app.hopper.dev/sso/saml/<org-slug>`
3. Upload your IdP's metadata XML, or paste the SSO URL and certificate.
4. Add your email domain and verify it with a DNS TXT record.
5. Click **Test sign-in**, then **Enable**.

For `eu-west` projects, use `app.eu-west.hopper.dev` in the URLs above.

### Enforcing SSO

After SSO works, turn on **Require SSO**. Members with your verified domain must then sign in through your IdP. The Owner can still sign in with a password and 2FA, as a break-glass account.

### Just-in-time provisioning

Users who sign in through SSO for the first time are added with the **Developer** role by default. Change the default role on the SSO settings page.

## SCIM

SCIM 2.0 lets your IdP create, update and remove Hopper users automatically. Generate a SCIM token in **Settings → Security → SCIM**. The SCIM base URL is `https://app.hopper.dev/scim/v2`. You can map IdP groups to Hopper roles.

Removing a user in your IdP removes them from Hopper within a few minutes and ends their sessions. API keys they created keep working; review them in **Settings → API keys**.

## Audit logs

Audit logs record who did what in your organization, including:

- sign-ins and failed sign-ins
- API key creation and revocation
- member invites, removals and role changes
- changes to webhooks, alerts, schedules and SSO settings
- replays, purges and bulk cancels

Audit logs are kept for **1 year**. View them in **Settings → Audit log**, export them as CSV, or read them from the API at `GET /v2/audit-events`.

## Getting Enterprise

Contact sales at sales@hopper.dev.
