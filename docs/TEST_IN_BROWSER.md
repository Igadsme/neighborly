# Test Neighborly in your browser

GitHub Codespaces runs the whole app on a GitHub machine: web app, API,
database, photo storage and a test email inbox. Nothing is installed or stored
on your own computer. It is a private test copy, not a deployment.

## Open it

1. Open <https://codespaces.new/Igadsme/neighborly>, keep the 2-core machine and
   choose **Create codespace**.
2. Wait for the terminal to say **Neighborly is running**. The first start
   installs and builds everything, so it takes several minutes.
3. Open the **Ports** tab next to the terminal and use the globe icon beside:

| Port | What it is |
| --- | --- |
| 8443 Neighborly | The app |
| 8444 Neighborly, second neighbor | The same app and data, with its own sign-in |
| 8025 Test email inbox | Every email the app sends |

Leave the ports set to **Private**. The sample accounts have a published
password, so a public port would let anyone in.

## Sign in

- **New account:** sign up on 8443 with any made-up address. The confirmation
  email arrives in the inbox on 8025 within a few seconds. Click its link.
- **Sample account:** `seed.priya@example.com`, or `marcus`, `david`, `aaliyah`,
  `james`, `sofia`, `tyler`, `nadia` or `rosa` in place of `priya`. The password
  is `neighborly-local-seed`. These are already confirmed.

No email leaves the machine. Links in emails always open port 8443, so make new
accounts there.

## Try both sides of an exchange

1. On 8443, sign in as yourself and post a request.
2. On 8444, sign in as Priya, find the request and send an offer.
3. On 8443, accept the offer and open the conversation.
4. Message each other, schedule a meetup, start the exchange, mark it complete
   on both sides and leave reviews.

## Stop or delete it

GitHub's free plan includes 120 core hours and 15 GB of storage a month, as of
December 2026. A 2-core machine uses two core hours for every hour it runs, so
that is about 60 hours. See [GitHub's current allowance][billing].

- **Stop:** at <https://github.com/codespaces>, choose **⋯ → Stop codespace**.
  Closing the tab does not stop it; GitHub does after 30 minutes without use.
  Your test data is kept, and the app starts again when you reopen it.
- **Delete:** the same menu, **Delete**. This erases the test data and stops the
  storage use. GitHub also deletes a codespace that has been stopped for 30 days.

[billing]: https://docs.github.com/en/billing/concepts/product-billing/github-codespaces

## Get the newest code

Delete the codespace and create another, or keep your test data and run this in
the terminal:

```bash
git pull && bash .devcontainer/setup.sh && bash .devcontainer/start.sh
```

## If something is wrong

- Run `bash .devcontainer/start.sh`. It restarts everything and prints the logs
  if the app does not start.
- The logs are in `/tmp/neighborly/`: `api.log`, `web.log`, `web-second.log`.

## What is checked

`.github/workflows/browser-test-copy.yml` builds this setup in the Codespaces
image and runs the two-neighbor journey and the marketplace journeys in it. It
does not run inside GitHub Codespaces itself, so GitHub's port forwarding is not
covered by CI.
