export default async function run(page) {
  await page.goto("http://localhost:5173/active-logs");
  await page.waitForTimeout(2200);
  await page.evaluate(() =>
    document.querySelector('[aria-label="Close announcement"]')?.click(),
  );
  await page.waitForTimeout(500);
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(400);

  return await page.evaluate(() => {
    const pick = (sel) => document.querySelector(sel);
    const box = (el) => {
      if (!el) return null;
      const r = el.getBoundingClientRect();
      const cs = getComputedStyle(el);
      return {
        top: Math.round(r.top),
        height: Math.round(r.height),
        position: cs.position,
        zIndex: cs.zIndex,
        overflow: cs.overflow,
        marginTop: cs.marginTop,
      };
    };
    return {
      page: pick(".dashboard-app") && box(pick(".dashboard-app")),
      shell: box(pick(".dashboard-main-shell")),
      header: box(pick(".dashboard-header")),
      content: box(pick(".dashboard-content")),
      pageWrap: box(pick(".dashboard-page-transition")),
      hero: box(pick(".al-hero")),
      userPage: box(pick(".user-activelogs-page")),
      mainEl: box(pick("main.dashboard-content")),
    };
  });
}
