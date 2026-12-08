export default async function run(page) {
  const out = {};
  await page.setViewportSize({ width: 1440, height: 950 });

  await page.goto("http://localhost:5173/active-logs");
  await page.waitForTimeout(2000);
  await page.evaluate(() => {
    localStorage.setItem("panda-numbers-theme", "light");
    document.documentElement.dataset.theme = "light";
    document.querySelector('[aria-label="Close announcement"]')?.click();
  });
  await page.waitForTimeout(600);

  const read = () =>
    page.evaluate(() => {
      const sb = document.querySelector(".dashboard-sidebar");
      const active = document.querySelector(".dashboard-nav-item.active");
      const logo = document.querySelector(".brand-logo-square");
      const cs = (el) => (el ? getComputedStyle(el) : null);
      return {
        sidebars: document.querySelectorAll(".dashboard-sidebar").length,
        sidebarBg: cs(sb)?.backgroundColor,
        activeLabel: active?.innerText?.trim(),
        activeBg: cs(active)?.backgroundColor,
        activeColor: cs(active)?.color,
        logoBg: cs(logo)?.backgroundImage?.slice(0, 60),
        brandP: cs(document.querySelector(".brand-logo-p"))?.color,
      };
    });

  out.light = await read();
  await page.screenshot({ path: "qa-side-light.png" });

  await page.evaluate(() => {
    localStorage.setItem("panda-numbers-theme", "dark");
    document.documentElement.dataset.theme = "dark";
  });
  await page.waitForTimeout(600);
  out.dark = await read();
  await page.screenshot({ path: "qa-side-dark.png" });

  return out;
}
