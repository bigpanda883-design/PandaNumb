// QA: admin adds an Active Logs product through the real UI.
export default async function run(page, ui) {
  const steps = [];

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
  steps.push(["after login url", page.url()]);

  await page.goto("http://localhost:5173/admin/active-logs");
  await page.waitForTimeout(2500);
  steps.push(["admin url", page.url()]);
  steps.push([
    "has heading",
    await page.getByText("Active Logs products").count(),
  ]);

  // Open the add-product form
  await page
    .getByRole("button", { name: /Add product/ })
    .first()
    .click();
  await page.waitForTimeout(600);

  await page
    .getByPlaceholder("e.g. WhatsApp USA aged account")
    .fill("QA Gmail Account");
  await page.locator("form select").nth(0).selectOption("gmail");
  await page.locator('input[type="number"]').nth(0).fill("4500");
  await page
    .getByPlaceholder(/What the buyer receives/)
    .fill(
      "A verified Gmail account with recovery access. Delivered instantly to your My Purchases page.",
    );
  await page
    .getByPlaceholder(/One unit per line/)
    .fill(
      "gmail: qa.one@example.com | recovery: AAA-111\ngmail: qa.two@example.com | recovery: BBB-222",
    );
  await page.locator('input[type="number"]').nth(1).fill("2");

  await page.getByRole("button", { name: /Create product/ }).click();
  await page.waitForTimeout(2500);

  steps.push([
    "notice",
    await page
      .locator(".admin-notice")
      .innerText()
      .catch(() => ""),
  ]);
  steps.push(["cards", await page.locator(".alt-product-card").count()]);
  steps.push([
    "first card text",
    await page
      .locator(".alt-product-card")
      .first()
      .innerText()
      .catch(() => ""),
  ]);

  await page.screenshot({ path: "qa-al-admin.png", fullPage: true });
  return { steps };
}
