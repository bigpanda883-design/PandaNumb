export default async function run(page) {
  await page.setViewportSize({ width: 1440, height: 1100 });
  await page.goto("http://localhost:5173/login", {
    waitUntil: "domcontentloaded",
  });
  await page.waitForTimeout(600);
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
    if (d.token) {
      sessionStorage.setItem("panda-numbers-auth", JSON.stringify(d.user));
      sessionStorage.setItem("panda-numbers-auth-token", d.token);
    }
  });

  await page.goto("http://localhost:5173/admin/dashboard", {
    waitUntil: "domcontentloaded",
  });
  await page.waitForFunction(
    () => document.querySelectorAll(".ov-bar").length > 0,
    { timeout: 30000 },
  );
  await page.waitForTimeout(2500);

  const measured = await page.evaluate(() =>
    [...document.querySelectorAll(".ov-bar-wrap")].filter((li) => !li.querySelector(".ov-bar.is-empty")).slice(0, 3).map((li) => {
      const bar = li.querySelector(".ov-bar");
      const track = li.querySelector(".ov-bar-track");
      return {
        liH: Math.round(li.getBoundingClientRect().height),
        liW: Math.round(li.getBoundingClientRect().width),
        barH: Math.round(bar.getBoundingClientRect().height),
        trackH: Math.round(track.getBoundingClientRect().height),
        trackW: Math.round(track.getBoundingClientRect().width),
        varH: bar.style.getPropertyValue("--bar-height"),
        trackStyleH: getComputedStyle(track).height,
        trackDisplay: getComputedStyle(track).display,
      };
    }),
  );
  const plot = await page.evaluate(() => {
    const el = document.querySelector(".ov-bars"); const plotEl = document.querySelector(".ov-chart-plot"); const card = document.querySelector(".admin-sales-card");
    const s = getComputedStyle(el);
    return {
      h: Math.round(el.getBoundingClientRect().height),
      display: s.display,
      alignItems: s.alignItems,
      flex: s.flex,
    };
  });
  return { measured, plot };
}


