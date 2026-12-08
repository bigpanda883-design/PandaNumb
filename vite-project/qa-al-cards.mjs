export default async function run(page) {
  const out = {};

  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto("http://localhost:5173/active-logs");
  await page.waitForTimeout(2500);
  await page.evaluate(() =>
    document.querySelector('[aria-label="Close announcement"]')?.click(),
  );
  await page.waitForTimeout(500);

  out.before = await page.evaluate(() => ({
    activeNav: [
      ...document.querySelectorAll(".mk-nav-item.is-active span"),
    ].map((e) => e.innerText),
    cards: document.querySelectorAll(".al-product-card").length,
    logos: document.querySelectorAll(".al-card-media .app-logo").length,
    buyButtons: document.querySelectorAll(".al-buynow").length,
    stockBadges: [...document.querySelectorAll(".al-stock-badge")].map((e) =>
      e.innerText.trim(),
    ),
  }));

  // Expand the first description.
  await page.locator(".al-show-desc").first().click();
  await page.waitForTimeout(400);
  out.expanded = await page.evaluate(() => ({
    open: document
      .querySelector(".al-show-desc")
      ?.getAttribute("aria-expanded"),
    descVisible: Boolean(document.querySelector(".al-card-description")),
    text: document
      .querySelector(".al-card-description p")
      ?.innerText?.slice(0, 60),
  }));

  await page.screenshot({ path: "qa-card-expanded.png" });

  // BUY NOW on an in-stock product must navigate to its details.
  const buyIndex = await page.evaluate(() => {
    const buttons = [...document.querySelectorAll(".al-buynow")];
    return buttons.findIndex((b) => !b.disabled);
  });
  if (buyIndex >= 0) {
    await page.locator(".al-buynow").nth(buyIndex).click();
    await page.waitForTimeout(1500);
    out.afterBuy = {
      url: page.url(),
      hasTitle: await page.locator(".al-details-info h1").count(),
    };
  }

  // Mobile: no horizontal overflow, price and BUY NOW still visible.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("http://localhost:5173/active-logs");
  await page.waitForTimeout(2000);
  out.mobile = await page.evaluate(() => ({
    overflow:
      document.documentElement.scrollWidth >
      document.documentElement.clientWidth + 1,
    priceVisible: [...document.querySelectorAll(".al-card-price")].every(
      (e) => e.getBoundingClientRect().width > 0,
    ),
    buyVisible: [...document.querySelectorAll(".al-buynow")].every(
      (e) => e.getBoundingClientRect().width > 0,
    ),
  }));
  await page.screenshot({ path: "qa-card-mobile.png" });

  return out;
}
