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
  await page.evaluate(() =>
    document.querySelector('[aria-label="Close announcement"]')?.click(),
  );
  await page.waitForTimeout(500);

  // Scroll so the hero is at the very top of the viewport - the worst case.
  await page.evaluate(() => {
    const hero = document.querySelector(".al-hero");
    window.scrollTo(0, hero.getBoundingClientRect().top + window.scrollY - 0);
  });
  await page.waitForTimeout(400);

  const geo = await page.evaluate(() => {
    const b = (s) => {
      const el = document.querySelector(s);
      if (!el) return null;
      const r = el.getBoundingClientRect();
      const cs = getComputedStyle(el);
      return {
        top: Math.round(r.top),
        bottom: Math.round(r.bottom),
        position: cs.position,
        z: cs.zIndex,
      };
    };
    return {
      header: b(".dashboard-header"),
      hero: b(".al-hero"),
      heroButtons: b(".al-hero-actions"),
      contentScrollTop: document.querySelector(".dashboard-content")?.scrollTop,
      bodyScrollTop: window.scrollY,
    };
  });
  await page.screenshot({ path: "qa-hero-clip.png" });
  return geo;
}
