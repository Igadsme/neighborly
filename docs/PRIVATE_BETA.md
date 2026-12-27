# Private beta: invite-only sign-up

**Nobody has been invited.** The code below makes invites possible; it sends
nothing and contacts no one.

## How it works

- `SIGNUP_MODE=invite` makes sign-up need an invite code. `open` (the default
  outside production) lets anyone sign up. Production defaults to `invite` in
  `compose.production.yml`.
- A moderator or admin makes codes at **Staff → Beta invites** (`/staff/invites`).
  Each code has a label (who it is for), a number of uses (1 to 100) and an
  expiry (1 to 90 days). The code is shown once, when it is made; only its
  SHA-256 hash is stored. Codes look like `NB-7KQ2-XM4P-9RTA` and are read
  without regard to case, spaces or dashes.
- A code can be revoked at any time. Expired, used-up and revoked codes are
  refused at sign-up with a plain message.
- Each sign-up records which invite it used (`User.betaInviteId`), so you can
  see how each group of testers found you. A sign-up that fails for any other
  reason does not use up the code, and two people racing for the last use of a
  one-use code cannot both get in (one database update decides).
- Sign-up also asks people to accept the terms once `LEGAL_TERMS_VERSION` is
  set. The version and time they accepted are stored on the account. While the
  variable is empty, no box is shown, because the pages are still drafts.

## Running a beta (owner steps, not done)

1. Deploy staging with `SIGNUP_MODE=invite` (see `docs/DEPLOY_HOST.md`).
2. Make one code per group of testers at `/staff/invites`, with a label you will
   recognize later.
3. Send the codes yourself, by whatever channel you choose.
4. Revoke a code when its group is done, or let it expire.

Opening sign-up to everyone is one change: `SIGNUP_MODE=open` and a restart.
