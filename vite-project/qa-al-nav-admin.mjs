export default async function run(page) {
  await page.goto("http://localhost:5173/login");
  await page.waitForTimeout(800);
  const login = await page.evaluate(async () => {
    const r = await fetch("/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "qa-admin@panda.test",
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
  await page.goto("http://localhost:5173/admin/support");
  await page.waitForTimeout(2000);
  const nav = await page.evaluate(() => ({
    items: [...document.querySelectorAll(".admin-side-item span")].map(
      (e) => e.innerText,
    ),
    heading: document.querySelector(".admin-dashboard-header strong")
      ?.innerText,
    activeItem: document.querySelector(".admin-side-item.active span")
      ?.innerText,
  }));
  return { login, nav };
}
