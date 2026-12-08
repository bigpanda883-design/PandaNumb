export default async function run(page) {
  const errors = [];
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text().slice(0, 240));
  });
  page.on("pageerror", (e) =>
    errors.push("PAGEERROR " + String(e).slice(0, 240)),
  );

  await page.setViewportSize({ width: 1440, height: 1100 });
  await page.goto("http://localhost:5173/login", {
    waitUntil: "domcontentloaded",
  });
  await page.waitForTimeout(600);
  const login = await page.evaluate(async () => {
    const r = await fetch("/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "qa-admin@panda.test",
        password: "PandaQa!2026",
      }),
    });
    const d = await r.json();
    if (d.token) {
      sessionStorage.setItem("panda-numbers-auth", JSON.stringify(d.user));
      sessionStorage.setItem("panda-numbers-auth-token", d.token);
    }
    return { status: r.status, role: d.user?.role, err: d.message || null };
  });

  await page.goto("http://localhost:5173/admin/dashboard", {
    waitUntil: "domcontentloaded",
  });
  await page.waitForFunction(
    () => document.querySelectorAll(".admin-kpi-card").length >= 5,
    { timeout: 30000 },
  );
  await page.waitForTimeout(2500);

  const kpis = await page.evaluate(() =>
    [...document.querySelectorAll(".admin-kpi-card")].map((card) => ({
      label: card.querySelector("small")?.innerText,
      value: card.querySelector("strong")?.innerText,
      hint: card.querySelector(".admin-kpi-live")?.innerText,
    })),
  );
  const chart = await page.evaluate(() => ({
    bars: document.querySelectorAll(".ov-bar").length,
    labels: [...document.querySelectorAll(".ov-bars-axis small")]
      .map((n) => n.innerText)
      .slice(0, 14),
    empty: Boolean(document.querySelector(".ov-chart-empty-state")),
    height: document.querySelector(".admin-chart")?.getBoundingClientRect()
      .height,
  }));
  await page.screenshot({ path: "qa-admin-desktop.png" });

  await page.setViewportSize({ width: 390, height: 900 });
  await page.waitForTimeout(900);
  await page.screenshot({ path: "qa-admin-mobile.png" });

  return { login, kpis, chart, errors: errors.slice(0, 10) };
}
