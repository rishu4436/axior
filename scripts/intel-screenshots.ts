/** Captures Intelligence screenshots (desktop 1440, mobile 390) from a running AXIOR server. Usage: tsx scripts/intel-screenshots.ts <baseUrl> <outDir> <name:path[:clickText]>... */
import { chromium } from "@playwright/test";
import { mkdirSync } from "node:fs";

const [base, out, ...targets] = process.argv.slice(2);
mkdirSync(out!, { recursive: true });
const browser = await chromium.launch();
for (const [vw, vh, label] of [[1440, 900, "desktop-1440"], [390, 844, "mobile-390"]] as const) {
  const ctx = await browser.newContext({ viewport: { width: vw, height: vh }, deviceScaleFactor: 1, colorScheme: "dark" });
  const page = await ctx.newPage();
  for (const t of targets) {
    const [name, path, click] = t.split("|");
    await page.goto(`${base}${path}`, { waitUntil: "load", timeout: 60_000 });
    await page.waitForTimeout(1500); // hydration
    if (click) {
      const tab = page.getByRole("tab", { name: click });
      for (let i = 0; i < 5 && (await tab.getAttribute("aria-selected")) !== "true"; i++) { await tab.click(); await page.waitForTimeout(500); }
    }
    await page.waitForFunction(() => !document.body.innerText.match(/Loading [a-z &-]+…|Scanning…/), null, { timeout: 90_000 }).catch(() => {});
    await page.waitForTimeout(1000);
    await page.screenshot({ path: `${out}/${label}-${name}.png`, fullPage: label.startsWith("mobile") ? false : true });
    console.log(`${label}-${name}`);
  }
  await ctx.close();
}
await browser.close();
