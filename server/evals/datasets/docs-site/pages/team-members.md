---
title: Team members and roles
path: /docs/account/team-members
---

# Team members and roles

An organization can have several members. Each member has one role, which applies to every project in the organization.

## Roles

| Permission | Owner | Admin | Developer | Viewer |
|---|---|---|---|---|
| View runs, logs, metrics | ✓ | ✓ | ✓ | ✓ |
| Replay, cancel, run now | ✓ | ✓ | ✓ | |
| Create `dev` / `staging` API keys | ✓ | ✓ | ✓ | |
| Create `prod` API keys | ✓ | ✓ | | |
| Manage webhooks, alerts, schedules | ✓ | ✓ | ✓ | |
| Purge the dead-letter queue in `prod` | ✓ | ✓ | | |
| Invite and remove members | ✓ | ✓ | | |
| Create and delete projects | ✓ | ✓ | | |
| Billing and plan changes | ✓ | | | |
| SSO and security settings | ✓ | ✓ | | |
| Delete the organization, transfer ownership | ✓ | | | |

Each organization has exactly one Owner.

Viewers don't count toward your seat limit on Team and Enterprise plans. On Free and Pro, every member counts.

## Seat limits

| Plan | Members |
|---|---|
| Free | 2 |
| Pro | 5 |
| Team | 20 |
| Enterprise | Unlimited |

## Inviting members

1. Go to **Settings → Members → Invite**.
2. Enter one or more email addresses and choose a role.
3. The invite link is valid for **7 days**. Resend it from the same page if it expires.

On Enterprise with **Require SSO** on, invited users sign in through your identity provider.

## Changing roles

Owners and Admins can change any member's role, except the Owner's. An Admin can't promote someone to Owner.

## Transferring ownership

The Owner can transfer ownership to an existing Admin under **Settings → Organization → Transfer ownership**. The previous Owner becomes an Admin. The new Owner must confirm by email within 48 hours.

## Removing a member

Removing a member signs them out everywhere. API keys they created are not revoked automatically; the dashboard lists them so you can decide.

## Several organizations

One user can belong to several organizations, for example a personal one and their company's. Switch between them from the menu in the top-left corner.
