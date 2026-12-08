// QA: buyer searches the marketplace, buys a product, then opens its access
// details in My Purchases.
export default async function run(page, ui) {
  const steps = [];
  await page.setViewportSize({ width: 1440, height: 950 });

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
  await page.waitForTimeout(2500);

  await page.goto("http://localhost:5173/active-logs");
  await page.waitForTimeout(2000);
  steps.push(["market cards", await page.locator(".al-product-card").count()]);
  steps.push(["categories", await page.locator(".al-category").count()]);
  await page.screenshot({ path: "qa-al-market.png" });

  // Search by application name
  await page
    .getByPlaceholder(/Search by product name or application/)
    .fill("gmail");
  await page.waitForTimeout(1200);
  steps.push([
    "after search cards",
    await page.locator(".al-product-card").count(),
  ]);

  // Open the product
  await page.locator(".al-product-card").first().click();
  await page.waitForTimeout(1800);
  steps.push(["details url", page.url()]);
  steps.push([
    "details title",
    await page
      .locator(".al-details-info h1")
      .innerText()
      .catch(() => ""),
  ]);
  steps.push([
    "wallet shown",
    await page
      .locator(".al-buy-wallet strong")
      .innerText()
      .catch(() => ""),
  ]);
  await page.screenshot({ path: "qa-al-details.png" });

  // Buy
  await page.getByRole("button", { name: /Buy now/ }).click();
  await page.waitForTimeout(3000);
  steps.push([
    "confirmation",
    await page
      .locator(".al-confirmation")
      .innerText()
      .catch(() => "NONE"),
  ]);
  await page.screenshot({ path: "qa-al-purchased.png" });

  // My Purchases
  await page.goto("http://localhost:5173/my-purchases");
  await page.waitForTimeout(2000);
  steps.push([
    "purchase cards",
    await page.locator(".al-purchase-card").count(),
  ]);
  steps.push([
    "purchase text",
    await page
      .locator(".al-purchase-card")
      .first()
      .innerText()
      .catch(() => ""),
  ]);

  // Reveal access details
  await page.locator(".al-purchase-toggle").first().click();
  await page.waitForTimeout(700);
  await page.getByRole("button", { name: /Reveal access details/ }).click();
  await page.waitForTimeout(1800);
  steps.push([
    "access details",
    await page
      .locator(".al-access-body pre")
      .innerText()
      .catch(() => "NONE"),
  ]);
  await page.screenshot({ path: "qa-al-access.png" });

  return { steps };
}
