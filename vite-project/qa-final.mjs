export default async function run(page) {
  const out = {};
  await page.setViewportSize({ width: 1440, height: 950 });
  await page.goto("http://localhost:5173/login");
  await page.waitForTimeout(700);
  await page.evaluate(async () => {
    const r = await fetch("/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "qa-buyer@panda.test",
        password: "PandaQa!2026",
      }),
    });
    const d = await r.json();
    sessionStorage.setItem("panda-numbers-auth", JSON.stringify(d.user));
    sessionStorage.setItem("panda-numbers-auth-token", d.token);
  });

  await page.goto("http://localhost:5173/active-logs");
  await page.waitForTimeout(2400);
  await page.evaluate(() => {
    localStorage.setItem("panda-numbers-theme", "light");
    document.documentElement.dataset.theme = "light";
    document.querySelector('[aria-label="Close announcement"]')?.click();
  });
  await page.waitForTimeout(700);
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(400);

  out.check = await page.evaluate(() => {
    const groups = [...document.querySelectorAll(".al-group")].map((g) => ({
      header: g
        .querySelector(".al-group-header")
        ?.innerText?.replace(/\s+/g, " ")
        .trim(),
      cards: g.querySelectorAll(".al-product-card").length,
    }));
    return {
      viewport: window.innerWidth,
      mobileNavVisible:
        getComputedStyle(document.querySelector(".mobile-bottom-nav"))
          .display !== "none",
      groups,
      totalCards: document.querySelectorAll(".al-product-card").length,
      premiumBadges: document.querySelectorAll(".al-badge.premium").length,
      newBadges: document.querySelectorAll(".al-badge.new").length,
      curatedRows: document.querySelectorAll(".al-row").length,
      overflowX:
        document.documentElement.scrollWidth >
        document.documentElement.clientWidth + 1,
    };
  });
  await page.screenshot({ path: "qa-final-top.png" });

  await page.evaluate(() =>
    document.querySelector(".al-results")?.scrollIntoView({ block: "start" }),
  );
  await page.waitForTimeout(500);
  await page.screenshot({ path: "qa-final-list.png" });
  return out;
}
