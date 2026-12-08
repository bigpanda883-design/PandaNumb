export default async function run(page) {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto("http://localhost:5173/active-logs");
  await page.waitForTimeout(2500);
  await page.evaluate(() => {
    document.querySelector('[aria-label="Close announcement"]')?.click();
  });
  await page.waitForTimeout(700);

  const info = await page.evaluate(() => ({
    logoCount: document.querySelectorAll(".app-logo").length,
    categories: [...document.querySelectorAll(".al-category strong")].map(
      (e) => e.innerText,
    ),
    tiles: [...document.querySelectorAll(".al-category-icon .app-logo")].map(
      (e) => ({
        bg: getComputedStyle(e).backgroundColor,
        svg: Boolean(e.querySelector("svg")),
      }),
    ),
    productLogos: [
      ...document.querySelectorAll(".al-product-fallback .app-logo"),
    ].map((e) => getComputedStyle(e).backgroundColor),
  }));
  await page.screenshot({ path: "qa-logos.png" });
  return info;
}
