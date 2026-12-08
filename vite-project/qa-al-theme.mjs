// QA: screenshots at desktop width, light + dark.
export default async function run(page) {
  const results = {};
  await page.setViewportSize({ width: 1440, height: 950 });

  for (const theme of ["light", "dark"]) {
    await page.evaluate((t) => {
      document.documentElement.setAttribute("data-theme", t);
    }, theme);

    await page.goto("http://localhost:5173/my-purchases");
    await page.waitForTimeout(1800);
    await page
      .locator(".al-purchase-toggle")
      .first()
      .click()
      .catch(() => {});
    await page.waitForTimeout(900);
    await page
      .getByRole("button", { name: /Reveal access details/ })
      .click()
      .catch(() => {});
    await page.waitForTimeout(1500);
    results[theme] = await page.evaluate(() => ({
      overflow:
        document.documentElement.scrollWidth >
        document.documentElement.clientWidth + 1,
      stats: [...document.querySelectorAll(".al-purchases-stats strong")].map(
        (e) => e.innerText,
      ),
      headerOverlap:
        document.querySelector(".dashboard-header").getBoundingClientRect()
          .bottom >
        document.querySelector(".al-purchases-hero").getBoundingClientRect()
          .top,
    }));
    await page.screenshot({ path: `qa-al-purchases-${theme}.png` });
  }

  await page.evaluate(() =>
    document.documentElement.setAttribute("data-theme", "light"),
  );
  await page.goto("http://localhost:5173/active-logs");
  await page.waitForTimeout(1800);
  results.marketOverflow = await page.evaluate(
    () =>
      document.documentElement.scrollWidth >
      document.documentElement.clientWidth + 1,
  );
  await page.screenshot({ path: "qa-al-market-desktop.png" });
  return results;
}
