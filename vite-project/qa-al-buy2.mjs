// QA: buy the product and reveal access details (assumes an already-logged-in page).
export default async function run(page) {
  const steps = [];

  await page.goto("http://localhost:5173/active-logs");
  await page.waitForTimeout(2000);
  // The existing WhatsApp announcement popup covers the page on first visit.
  const closePopup = page.getByRole("button", { name: "Close announcement" });
  if (await closePopup.count()) {
    await closePopup.first().click();
    await page.waitForTimeout(500);
  }
  await page.locator(".al-product-card").first().click();
  await page.waitForTimeout(1800);
  steps.push(["details url", page.url()]);
  steps.push([
    "title",
    await page
      .locator(".al-details-info h1")
      .innerText()
      .catch(() => ""),
  ]);
  steps.push([
    "price",
    await page
      .locator(".al-buy-price strong")
      .innerText()
      .catch(() => ""),
  ]);
  steps.push([
    "wallet",
    await page
      .locator(".al-buy-wallet strong")
      .innerText()
      .catch(() => ""),
  ]);
  steps.push(["related", await page.locator(".al-related-card").count()]);

  await page.getByRole("button", { name: /Buy now/ }).click();
  await page.waitForTimeout(3000);
  steps.push([
    "confirmation",
    await page
      .locator(".al-confirmation")
      .innerText()
      .catch(() => "NONE"),
  ]);
  steps.push([
    "stock after",
    await page
      .locator(".al-details-stock")
      .innerText()
      .catch(() => ""),
  ]);

  await page.goto("http://localhost:5173/my-purchases");
  await page.waitForTimeout(2000);
  steps.push(["purchases", await page.locator(".al-purchase-card").count()]);
  steps.push([
    "card",
    await page
      .locator(".al-purchase-card")
      .first()
      .innerText()
      .catch(() => ""),
  ]);

  await page.locator(".al-purchase-toggle").first().click();
  await page.waitForTimeout(600);
  await page.getByRole("button", { name: /Reveal access details/ }).click();
  await page.waitForTimeout(1800);
  steps.push([
    "access",
    await page
      .locator(".al-access-body pre")
      .innerText()
      .catch(() => "NONE"),
  ]);
  return { steps };
}
