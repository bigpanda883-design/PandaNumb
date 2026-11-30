export default async function run(page) {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto("http://localhost:5173/login", {
    waitUntil: "domcontentloaded",
  });
  await page.evaluate(() => {
    sessionStorage.clear();
    localStorage.clear();
  });
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.locator("#login-email").fill("overview.qa@panda.test");
  await page.locator("#login-password").fill("SmokePass1!");
  await page.locator('button[type="submit"]').click();
  await page.waitForTimeout(3500);

  await page.goto("http://localhost:5173/admin/dashboard", {
    waitUntil: "domcontentloaded",
  });
  await page.waitForSelector(".admin-kpi-card .ov-count", { timeout: 20000 });
  await page.waitForTimeout(2200); // let entrance + bar growth finish

  const kpis = await page.$$eval(".admin-kpi-card", (cards) =>
    cards.map((card) => ({
      label: card.querySelector("small")?.textContent,
      value: card.querySelector("strong")?.textContent.trim(),
    })),
  );
  const bars = await page.$$eval(".ov-bar", (bars) =>
    bars.map((bar) => ({
      height: bar.style.getPropertyValue("--bar-height"),
      transform: getComputedStyle(bar.querySelector(".ov-bar-track")).transform,
    })),
  );

  await page.screenshot({ path: "qa-overview-light.png", fullPage: true });

  // Hover the tallest bar to prove the tooltip renders.
  const target = page.locator(".ov-bar").nth(6);
  await target.hover();
  await page.waitForTimeout(400);
  await page.screenshot({
    path: "qa-overview-hover.png",
    clip: { x: 0, y: 130, width: 1440, height: 520 },
  });

  return {
    url: page.url(),
    kpis,
    bars,
    hero: await page.$eval(".ov-hero-meta", (n) =>
      n.innerText.replace(/\n/g, " | "),
    ),
    chartSummary: await page.$eval(".ov-chart-summary", (n) =>
      n.innerText.replace(/\n/g, " | "),
    ),
    liabilities: await page.$eval(
      ".admin-balance-card strong",
      (n) => n.textContent,
    ),
    tickerText: await page.$eval(".ov-ticker-group:first-child", (n) =>
      n.innerText.replace(/\n/g, " | ").slice(0, 300),
    ),
    emptyStates: await page.$$eval(".admin-empty-copy", (n) =>
      n.map((x) => x.innerText),
    ),
  };
}
