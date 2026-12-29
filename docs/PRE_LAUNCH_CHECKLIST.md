# Pre-launch checklist (milestone 20)

**Not launched. Not deployed. Nobody invited.** This is the list to work
through before a launch. Checking a row here does not authorize anything; each
"Owner" row is a decision or action only the product owner can take. It
replaces `docs/LAUNCH_CHECKLIST.md`, which was written before milestones 17 to
25 and is kept for history.

Status words: **Ready** (built and tested in this repo), **Owner** (waits on an
owner decision or action), **Manual** (needs a person to do it by hand).

## 1. Decisions only the owner can make

| Item | Status | Notes |
| --- | --- | --- |
| Hosting for staging and production | Owner | Any Linux VM with Docker works; see `docs/DEPLOY_HOST.md` |
| Domain and DNS | Owner | Needed for TLS, email sender verification and `PUBLIC_WEB_ORIGIN` |
| Managed Postgres 16 with PostGIS, and Redis | Owner | Backups and a restore drill come with the choice |
| Email provider (Resend or SMTP) and a verified sender | Owner | Production will not start without one unless `EMAIL_PROVIDER=none` |
| Photo storage (any S3-compatible bucket) | Owner | Photos stay off until all five `S3_` values are set |
| Error tracking | Owner | Not chosen; logs are JSON on stdout today |
| Lawyer review of the terms and privacy drafts | Owner | `docs/legal/REVIEW_NOTES.md` lists the questions |
| Open or invite-only sign-up at launch | Owner | Production defaults to invite-only |

## 2. Built and tested in this repo

| Item | Status | Where |
| --- | --- | --- |
| Production images and compose file | Ready | `compose.production.yml`, `Dockerfile`s; CI job `production-compose` |
| Env validation that refuses unsafe production settings | Ready | `backend/src/common/config/env.validation.ts` |
| Migrations applied on every deploy, backup taken first | Ready | `scripts/deploy-host.sh`; CI job `compose-guards` dry run |
| Read-only checks after each deploy | Ready | `scripts/check-deploy.sh` |
| Rollback to the previous version | Ready | `scripts/deploy-host.sh --rollback` |
| Email switches on with a key, holds mail safely without one | Ready | `docs/EMAIL_DELIVERY.md` |
| One-click unsubscribe in notification emails | Ready | `List-Unsubscribe` headers and `/unsubscribe` |
| Photo storage switches on with keys | Ready | `docs/STORAGE.md` |
| Invite-only sign-up with codes made by staff | Ready | `docs/PRIVATE_BETA.md`, `/staff/invites` |
| Terms consent at sign-up, stored with the version | Ready, off | Turns on when `LEGAL_TERMS_VERSION` is set |
| Draft terms and privacy pages | Ready, draft | `/terms`, `/privacy`, not linked yet |
| Automated accessibility checks (axe, WCAG 2.2 AA) on every screen, desktop and phone | Ready | `tests/e2e/accessibility.spec.ts` |
| Security headers, rate limits, CSRF, access matrix | Ready | `docs/SECURITY.md`, access matrix integration test |
| Dependency audit blocks moderate and higher | Ready | CI job `security-audit` |

## 3. By hand before launch

| Item | Status | Notes |
| --- | --- | --- |
| VoiceOver pass on a Mac and on an iPhone | Manual | `docs/MILESTONE_11_A11Y_MANUAL_CHECKLIST.md`; axe cannot judge whether screens make sense read aloud |
| Send a real email of each kind through the chosen provider | Manual | Verification, password reset, a notification, and its unsubscribe link |
| Upload a real photo to the chosen bucket, and delete it | Manual | Check location data is gone from the stored file |
| Restore a backup into a scratch database | Manual | Proves the backups work |
| Two-person walkthrough on staging | Manual | Sign up with an invite code, post, message, borrow, review |

## 4. Launch steps, in order (each needs the owner's yes)

1. Merge the launch prep pull request.
2. Fill in `.env.staging` on the staging host and run
   `scripts/deploy-host.sh staging --host …`.
3. Do section 3 on staging.
4. Make invite codes for the first testers and send them.
5. Run the beta; fix what comes up.
6. Put the reviewed legal text in, set `LEGAL_TERMS_VERSION`, link the pages.
7. Fill in `.env.production` and deploy production from a tag with
   `--confirm-production`.
8. Decide when to switch `SIGNUP_MODE` to `open`.
