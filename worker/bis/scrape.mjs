// Reads the BIS "WC Drafts" (draft standards open for comments) the way a visitor would: opens the public page in a real browser,
// opens each committee that has drafts, presses "Load More" until all are shown, and reads the text on screen. Once a day, one page at a time.
// Sends the records to the Hub (function reg-ingest). Nothing is guessed: a page that cannot be read is reported as a failure, never as "no drafts".
//   REG_INGEST_KEY   secret that lets this job add notices to the Hub (GitHub: Settings > Secrets > REG_INGEST_KEY)
//   REG_INGEST_URL   optional; defaults to the Hub's function address
//   REG_DRY_RUN=1    read and print, send nothing
import { chromium } from "playwright";
import { parseBisDetails, parseCommitteeLine } from "./parse.mjs";

const HOME = "https://standards.bis.gov.in/website/wc-drafts";
const URL_IN = process.env.REG_INGEST_URL || "https://ynoxxwkcuchvstsfxtqw.supabase.co/functions/v1/reg-ingest";
const KEY = process.env.REG_INGEST_KEY || ""; const DRY = process.env.REG_DRY_RUN === "1";
const PAUSE_MS = 1200;                      // polite gap between committees
const DEADLINE = Date.now() + 40 * 60000;   // never run longer than 40 minutes
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function send(payload) {
  if (DRY) return { dry: true };
  const r = await fetch(URL_IN, { method: "POST", headers: { "content-type": "application/json", "x-ingest-key": KEY }, body: JSON.stringify(payload) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`Hub answered ${r.status}: ${j.error || ""}`);
  return j;
}

async function openHome(page) {
  await page.goto(HOME, { waitUntil: "load", timeout: 60000 });
  await page.waitForFunction(() => /Total No\. of Documents:\s*\(\d+\)/.test(document.body.innerText) && document.querySelectorAll('li a[title="View Committee Documents"]').length > 0, null, { timeout: 45000 });
}

async function run() {
  const browser = await chromium.launch(process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {});   // PW_CHROMIUM: use an already installed Chromium
  const ctx = await browser.newContext({ userAgent: "Mozilla/5.0 (compatible; VeliteRegWatch/1.0; +https://hub.velite.in)", viewport: { width: 1300, height: 1200 } });
  const page = await ctx.newPage(); page.setDefaultTimeout(30000);
  const items = []; const problems = [];
  try {
    await openHome(page);
    const total = parseInt(/Total No\. of Documents:\s*\((\d+)\)/.exec(await page.locator("body").innerText())?.[1] || "0", 10);
    const anchors = page.locator('li a[title="View Committee Documents"]'); const n = await anchors.count();
    const committees = [];
    for (let i = 0; i < n; i++) {
      const c = parseCommitteeLine(await anchors.nth(i).evaluate((a) => a.parentElement.querySelector("span")?.innerText || ""), await anchors.nth(i).innerText());
      if (c && c.count > 0) committees.push({ ...c, index: i });
    }
    console.log(`Page says ${total} drafts in ${committees.length} committees.`);
    for (const c of committees) {
      if (Date.now() > DEADLINE) { problems.push("stopped at the time limit"); break; }
      try {
        const a = page.locator('li a[title="View Committee Documents"]').nth(c.index);
        await a.evaluate((e) => e.click());
        await page.waitForFunction(() => /Documents\s*\(\d+\)/.test(document.body.innerText) && document.body.innerText.includes("Committee Name:"), null, { timeout: 30000 });   // the cards, not just the heading
        for (let k = 0; k < 40; k++) {                       // "Load More" until all are shown
          const more = page.getByRole("button", { name: "Load More" });
          if (!(await more.count()) || !(await more.first().isVisible())) break;
          const before = (await page.locator("body").innerText()).split("Committee Name:").length;
          await more.first().click(); await sleep(1500);
          if ((await page.locator("body").innerText()).split("Committee Name:").length === before) await sleep(2000);
        }
        const dept = c.name.split(/\s+/)[0];
        const docs = parseBisDetails(await page.locator("body").innerText(), c.name, dept);
        if (docs.length !== c.count) problems.push(`${c.name}: page says ${c.count}, read ${docs.length}`);
        docs.forEach((d) => items.push({ ...d, url: page.url() }));
        console.log(`  ${c.name}: ${docs.length}/${c.count}`);
        await page.goBack().catch(() => {});
        await page.waitForFunction(() => document.querySelectorAll('li a[title="View Committee Documents"]').length > 0, null, { timeout: 20000 }).catch(async () => { await openHome(page); });
      } catch (e) { problems.push(`${c.name}: ${String(e.message).slice(0, 100)}`); await openHome(page).catch(() => {}); }
      await sleep(PAUSE_MS);
    }
    const seen = new Set(); const unique = items.filter((d) => { const k = `${d.doc_no}|${d.title}`; if (seen.has(k)) return false; seen.add(k); return true; });
    console.log(`Read ${unique.length} drafts (page total ${total}). ${problems.length ? "Problems: " + problems.join("; ") : "No problems."}`);
    if (!unique.length) throw new Error("No drafts could be read from the page (the page may have changed).");
    if (total && unique.length < total * 0.8) problems.push(`read ${unique.length} of ${total} drafts`);
    for (let i = 0; i < unique.length; i += 150) await send({ source: "bis", items: unique.slice(i, i + 150), total, problems: i + 150 >= unique.length ? problems : [], final: i + 150 >= unique.length });
    if (DRY) console.log(JSON.stringify(unique.slice(0, 3), null, 1));
  } catch (e) {
    console.error("FAILED:", e.message);
    await send({ source: "bis", items: [], error: String(e.message).slice(0, 300) }).catch((x) => console.error("could not report:", x.message));
    process.exitCode = 1;
  } finally { await browser.close(); }
}
run();
