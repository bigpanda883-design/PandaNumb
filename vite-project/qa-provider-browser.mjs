export default async function run(page, ui) {
  const consoleErrors = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });
  page.on("pageerror", (err) =>
    consoleErrors.push(`pageerror: ${err.message}`),
  );

  await page.goto("http://127.0.0.1:5173/login", {
    waitUntil: "domcontentloaded",
  });
  await page.waitForTimeout(2500);
  await page
    .locator('input[type="email"], input[name="email"]')
    .first()
    .fill("qa.provider.1796911991142@example.com");
  await page
    .locator('input[type="password"], input[name="password"]')
    .first()
    .fill("PandA#1234");
  const loginButton = page.getByRole("button", {
    name: /^(Login|Sign in|Log in)$/i,
  });
  await loginButton.first().click();
  await page.waitForTimeout(4000);
  const afterLoginUrl = page.url();
  const loginErrors = await page
    .locator("[role=alert], .form-error, .error")
    .allTextContents()
    .catch(() => []);

  await page.goto("http://127.0.0.1:5173/active-logs", {
    waitUntil: "domcontentloaded",
  });
  await page.waitForTimeout(4000);
  const accounts = await ui.snapshot({ full: false });
  await page.screenshot({ path: "qa-provider-accounts.png", fullPage: false });

  const tabs = await page.locator(".al-tab").allTextContents();
  const cards = await page.locator(".al-product-card").count();
  const firstPrice = await page
    .locator(".al-card-price")
    .first()
    .textContent()
    .catch(() => null);

  // Open the buy confirmation on the first card
  await page
    .locator(".al-buynow")
    .first()
    .click()
    .catch(() => {});
  await page.waitForTimeout(400);
  const confirmOpen = await page.locator(".al-confirm-card").count();
  const confirmTotal = await page
    .locator(".al-confirm-row.is-total strong")
    .textContent()
    .catch(() => null);
  await page.screenshot({ path: "qa-provider-confirm.png" });
  if (confirmOpen) {
    await page.locator(".al-confirm-card .al-ghost-button").first().click();
    await page.waitForTimeout(200);
  }

  await page.getByRole("button", { name: "Telegram Accounts" }).click();
  await page.waitForTimeout(3000);
  const tgCards = await page.locator(".al-product-card").count();
  const tgGroups = await page.locator(".al-group-header").allTextContents();
  await page.screenshot({ path: "qa-provider-telegram.png" });

  await page.getByRole("button", { name: "My Account Orders" }).click();
  await page.waitForTimeout(2500);
  const orderCards = await page.locator(".al-purchase-card").count();
  await page
    .locator(".al-purchase-toggle")
    .first()
    .click()
    .catch(() => {});
  await page.waitForTimeout(300);
  const orderDetails = await page.locator(".al-order-details").count();
  await page.screenshot({ path: "qa-provider-orders.png" });

  await page.getByRole("button", { name: "Purchase History" }).click();
  await page.waitForTimeout(2500);
  const historyCards = await page.locator(".al-purchase-card").count();

  // Mobile viewport check
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: "Buy Account" }).click();
  await page.waitForTimeout(2500);
  await page.screenshot({ path: "qa-provider-mobile.png", fullPage: false });
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth > window.innerWidth + 2,
  );

  return {
    afterLoginUrl,
    loginErrors,
    tabs,
    accountCards: cards,
    firstPrice,
    confirmOpen,
    confirmTotal,
    tgCards,
    tgGroups,
    orderCards,
    orderDetails,
    historyCards,
    mobileHorizontalOverflow: overflow,
    consoleErrors: consoleErrors.slice(0, 10),
  };
}
