// QA: force a fresh login, then navigate in-app (client-side) to /active-logs.
export default async function run(page, ui) {
  const steps = [];
  await page.setViewportSize({ width: 1440, height: 950 });

  await page.evaluate(() => {
    sessionStorage.clear();
    localStorage.clear();
  });
  await page.goto("http://localhost:5173/login");
  await page.waitForTimeout(1500);
  await page
    .getByRole("textbox", { name: "Email" })
    .first()
    .fill("qa-buyer@panda.test");
  await page
    .getByLabel("Password", { exact: false })
    .first()
    .fill("PandaQa!2026");
  await page
    .getByRole("button", { name: /^Login$/ })
    .first()
    .click();
  await page.waitForTimeout(3000);

  // In-app navigation via the sidebar link, exactly like a user.
  const link = page.getByRole("link", { name: "Active Logs" }).first();
  steps.push(["sidebar link found", await link.count()]);
  await link.click();
  await page.waitForTimeout(2500);
  steps.push(["url", page.url()]);
  steps.push(["cards", await page.locator(".al-product-card").count()]);
  steps.push([
    "chips active",
    await page.locator(".al-chip.active").allInnerTexts(),
  ]);
  steps.push([
    "search value",
    await page
      .getByPlaceholder(/Search by product name or application/)
      .inputValue(),
  ]);
  await page.screenshot({ path: "qa-al-market.png" });
  return { steps };
}
