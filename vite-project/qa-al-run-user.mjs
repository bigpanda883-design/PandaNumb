export default async function run(page) {
  await page.goto("http://localhost:5173/login");
  await page.waitForTimeout(800);
  const login = await page.evaluate(async () => {
    const r = await fetch("/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "qa-buyer@panda.test",
        password: "PandaQa!2026",
      }),
    });
    const data = await r.json();
    sessionStorage.setItem(
      "panda-numbers-auth",
      JSON.stringify({ ...data.user, balanceUpdatedAt: Date.now() }),
    );
    sessionStorage.setItem("panda-numbers-auth-token", data.token);
    return { ok: r.ok, role: data.user?.role };
  });

  await page.setViewportSize({ width: 1440, height: 950 });
  await page.goto("http://localhost:5173/active-logs");
  await page.waitForTimeout(2200);

  const result = await page.evaluate(() => {
    const close = document.querySelector('[aria-label="Close announcement"]');
    if (close) close.click();
    return null;
  });
  await page.waitForTimeout(600);

  const state = await page.evaluate(() => ({
    nav: [...document.querySelectorAll(".dashboard-nav-item span")].map(
      (e) => e.innerText,
    ),
    hasSupportLink: [...document.querySelectorAll("a")].some((a) =>
      a.href.includes("/admin/support"),
    ),
    heading: document.querySelector("h1")?.innerText,
    products: document.querySelectorAll(".al-product-card").length,
    buyButtons: document.querySelectorAll("button, a").length > 0,
  }));

  await page.screenshot({ path: "qa-run-market.png" });
  return { login, state, result };
}
