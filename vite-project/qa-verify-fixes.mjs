export default async function run(page) {
  await page.setViewportSize({ width: 1440, height: 950 });
  await page.goto("http://localhost:5173/login");
  await page.waitForTimeout(600);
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

  const check = await page.evaluate(() => ({
    counts: [...document.querySelectorAll(".al-category")].map((c) =>
      c.innerText.replace(/\s+/g, " ").trim(),
    ),
    premium: document.querySelectorAll(".al-badge.premium").length,
    newBadges: document.querySelectorAll(".al-badge.new").length,
    curatedRows: document.querySelectorAll(".al-row").length,
    groups: [...document.querySelectorAll(".al-group-header")].map((e) =>
      e.innerText.replace(/\s+/g, " ").trim(),
    ),
    heroTopVsHeader: (() => {
      const h = document
        .querySelector(".dashboard-header")
        .getBoundingClientRect();
      const hero = document.querySelector(".al-hero").getBoundingClientRect();
      return {
        headerBottom: Math.round(h.bottom),
        heroTop: Math.round(hero.top),
      };
    })(),
  }));
  await page.screenshot({ path: "qa-fixed-top.png" });
  return check;
}
