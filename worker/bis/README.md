# BIS watch (browser job)

Once a day this job opens the public BIS page **WC Drafts** (draft standards open for comments) in a real browser, like a visitor,
opens each committee that has drafts, presses *Load More* until all are shown, reads the text on screen, and sends the records to the
Velite Hub (Compliance > Regulatory watch). It reads one page at a time with a pause between pages and stops after 40 minutes.

* Runs on GitHub Actions (`.github/workflows/bis-watch.yml`), 07:30 AM India time. It can also be started by hand: Actions > BIS watch > Run workflow.
* **One-time setup:** add the repository secret `REG_INGEST_KEY` (GitHub > Settings > Secrets and variables > Actions > New repository secret).
  The value is the key stored in the Hub's private table `hub_reg_config` (row `ingest_key`). The key can only add notices to the Regulatory watch.
* If BIS changes the page so that nothing can be read, the job reports a failure (shown in the Sources panel) and adds nothing. It never reports "no drafts" when it simply could not read.
* Try it on your own computer without sending anything: `npm install`, `npx playwright install chromium`, then `npm run dry`.
* The reading rules are tested: `npm test`.
