# Milestones 17 to 20: launch prep

Everything that could be built before the owner picks a host, domain and
providers. **Nothing was deployed, no account was opened, nobody was invited,
and no money was spent.**

| Milestone | What this branch adds | Left for the owner |
| --- | --- | --- |
| 17 Accessibility | axe checks now also cover the legal pages, the unsubscribe page (with and without a full link) and the staff beta invite screen, on desktop and phone | VoiceOver pass by hand |
| 18 Production setup | `EMAIL_PROVIDER` with Resend or SMTP, held mail when unset, production refusing silent no-email; one-click unsubscribe links and headers; host-neutral `scripts/deploy-host.sh` and `scripts/check-deploy.sh`; draft terms and privacy pages | Host, domain, database, email and photo providers; lawyer review |
| 19 Private beta | `SIGNUP_MODE=invite`, hashed invite codes with uses and expiry, staff screen to make and revoke them, sign-up field, terms consent stored with its version | Deploying staging, making and sending codes |
| 20 Launch | `docs/PRE_LAUNCH_CHECKLIST.md` | Every launch step in its section 4 |

Docs: `docs/DEPLOY_HOST.md`, `docs/PRIVATE_BETA.md`,
`docs/legal/REVIEW_NOTES.md`, `docs/PRE_LAUNCH_CHECKLIST.md`, and the new
section at the end of `docs/EMAIL_DELIVERY.md`.

Database: migration `0024_launch_prep` adds the `BetaInvite` table, three
columns on `User` (`termsVersion`, `termsAcceptedAt`, `betaInviteId`) and
`EmailOutbox.headers`. It only adds, so a rollback across it is safe.
