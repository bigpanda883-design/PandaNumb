export default async function run(page) {
  const out = {};
  await page.setViewportSize({ width: 1440, height: 950 });

  await page.goto("http://localhost:5173/active-logs");
  await page.waitForTimeout(2200);
  await page.evaluate(() => {
    localStorage.setItem("panda-numbers-theme", "light");
    document.documentElement.dataset.theme = "light";
    document.querySelector('[aria-label="Close announcement"]')?.click();
  });
  await page.waitForTimeout(700);

  out.state = await page.evaluate(() => {
    const groups = [...document.querySelectorAll(".al-group")].map((g) => ({
      header: g
        .querySelector(".al-group-header")
        ?.innerText?.replace(/\s+/g, " ")
        .trim(),
      cards: g.querySelectorAll(".al-product-card").length,
    }));
    const first = document.querySelector(".al-product-card");
    const header = document.querySelector(".al-group-header");
    const cs = (e) => (e ? getComputedStyle(e) : null);
    return {
      groups,
      cards: document.querySelectorAll(".al-product-card").length,
      headerGradient: cs(header)?.backgroundImage?.slice(0, 80),
      cardBg: cs(first)?.backgroundColor,
      priceColor: cs(document.querySelector(".al-card-price"))?.color,
      stockBg: cs(document.querySelector(".al-stock-badge.is-ok"))
        ?.backgroundColor,
      buyBg: cs(document.querySelector(".al-buynow"))?.backgroundImage?.slice(
        0,
        70,
      ),
      // Is the top of the page hidden under the sticky header?
      heroTop: Math.round(
        document.querySelector(".al-hero")?.getBoundingClientRect().top ?? 0,
      ),
      headerBottom: Math.round(
        document.querySelector(".dashboard-header")?.getBoundingClientRect()
          .bottom ?? 0,
      ),
    };
  });

  await page.screenshot({ path: "qa-products-top.png" });

  // Scroll to the grouped catalogue itself.
  await page.evaluate(() =>
    document.querySelector(".al-results")?.scrollIntoView({ block: "start" }),
  );
  await page.waitForTimeout(600);
  await page.screenshot({ path: "qa-products-list.png" });

  return out;
}
