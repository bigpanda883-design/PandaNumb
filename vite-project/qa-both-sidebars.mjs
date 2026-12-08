export default async function run(page) {
  const out = {};
  await page.setViewportSize({ width: 1440, height: 950 });

  // Admin login
  await page.goto("http://localhost:5173/login");
  await page.waitForTimeout(700);
  await page.evaluate(async () => {
    const r = await fetch("/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "qa-admin@panda.test",
        password: "PandaQa!2026",
      }),
    });
    const d = await r.json();
    sessionStorage.setItem("panda-numbers-auth", JSON.stringify(d.user));
    sessionStorage.setItem("panda-numbers-auth-token", d.token);
  });

  await page.goto("http://localhost:5173/admin/active-logs");
  await page.waitForTimeout(2200);
  out.admin = await page.evaluate(() => {
    const sb = document.querySelector(".admin-dashboard-sidebar");
    const item = document.querySelector(".admin-side-item");
    const logo = document.querySelector(".admin-side-logo");
    const cs = (e) => (e ? getComputedStyle(e) : null);
    return {
      width: Math.round(sb.getBoundingClientRect().width),
      itemHeight: Math.round(item.getBoundingClientRect().height),
      itemFont: cs(item)?.fontSize,
      logo: Math.round(logo.getBoundingClientRect().width),
      itemCount: document.querySelectorAll(".admin-side-item").length,
      overflowX:
        document.documentElement.scrollWidth >
        document.documentElement.clientWidth + 1,
    };
  });
  await page.screenshot({ path: "qa-admin-side.png" });

  // Customer sidebar for comparison
  await page.evaluate(async () => {
    sessionStorage.clear();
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
  await page.waitForTimeout(2000);
  await page.evaluate(() => {
    localStorage.setItem("panda-numbers-theme", "light");
    document.documentElement.dataset.theme = "light";
    document.querySelector('[aria-label="Close announcement"]')?.click();
  });
  await page.waitForTimeout(600);
  out.user = await page.evaluate(() => {
    const sb = document.querySelector(".dashboard-sidebar");
    const item = document.querySelector(".dashboard-nav-item");
    const active = document.querySelector(".dashboard-nav-item.active");
    const logo = document.querySelector(".brand-logo-square");
    const cs = (e) => (e ? getComputedStyle(e) : null);
    return {
      width: Math.round(sb.getBoundingClientRect().width),
      sidebarBg: cs(sb)?.backgroundColor,
      itemHeight: Math.round(item.getBoundingClientRect().height),
      itemFont: cs(item)?.fontSize,
      activeBg: cs(active)?.backgroundColor,
      logo: Math.round(logo.getBoundingClientRect().width),
      logoBg: cs(logo)?.backgroundImage?.slice(0, 55),
      sidebars: document.querySelectorAll(".dashboard-sidebar").length,
    };
  });
  await page.screenshot({ path: "qa-user-side.png" });

  return out;
}
