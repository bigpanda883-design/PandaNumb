// QA: measure the admin Active Logs layout for overflow, then screenshot.
export default async function run(page, ui) {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page
    .getByRole("textbox", { name: "Email" })
    .first()
    .fill("qa-admin@panda.test");
  await page
    .getByLabel("Password", { exact: false })
    .first()
    .fill("PandaQa!2026");
  await page
    .getByRole("button", { name: /^Login$/ })
    .first()
    .click();
  await page.waitForTimeout(2500);
  await page.goto("http://localhost:5173/admin/active-logs");
  await page.waitForTimeout(2000);

  const metrics = await page.evaluate(() => {
    const doc = document.documentElement;
    const grid = document.querySelector(".alt-stat-grid");
    const content = document.querySelector(".admin-dashboard-content");
    const panel = document.querySelector(".admin-activelogs-page .admin-panel");
    return {
      docScrollWidth: doc.scrollWidth,
      docClientWidth: doc.clientWidth,
      horizontalOverflow: doc.scrollWidth > doc.clientWidth + 1,
      statGridWidth: grid?.getBoundingClientRect().width,
      statCardWidth: grid?.firstElementChild?.getBoundingClientRect().width,
      contentWidth: content?.getBoundingClientRect().width,
      panelRight: panel?.getBoundingClientRect().right,
      viewport: window.innerWidth,
    };
  });

  await page.screenshot({ path: "qa-al-admin-viewport.png" });
  return { metrics };
}
