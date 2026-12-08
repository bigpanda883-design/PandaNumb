export default async function run(page, ui) {
  const out = { steps: [] };
  const errors = [];
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text().slice(0, 200));
  });
  page.on("pageerror", (e) =>
    errors.push("PAGEERROR " + String(e).slice(0, 200)),
  );

  await page.goto("http://localhost:5173/login", {
    waitUntil: "domcontentloaded",
  });
  await page.waitForTimeout(800);

  const login = await page.evaluate(async () => {
    try {
      const r = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: "qa-buyer@panda.test",
          password: "PandaQa!2026",
        }),
      });
      const d = await r.json();
      if (d.token) {
        sessionStorage.setItem("panda-numbers-auth", JSON.stringify(d.user));
        sessionStorage.setItem("panda-numbers-auth-token", d.token);
      }
      return {
        status: r.status,
        hasToken: Boolean(d.token),
        err: d.message || null,
        role: d.user?.role,
      };
    } catch (e) {
      return { error: String(e) };
    }
  });
  out.login = login;

  await page.goto("http://localhost:5173/dashboard", {
    waitUntil: "domcontentloaded",
  });
  await page.waitForTimeout(4000);
  out.dashboard = await page.evaluate(() => ({
    url: location.pathname,
    text: document.body.innerText.replace(/\s+/g, " ").slice(0, 400),
  }));
  await page.screenshot({ path: "qa-dashboard.png" });

  await page.goto("http://localhost:5173/active-sms", {
    waitUntil: "domcontentloaded",
  });
  await page.waitForTimeout(5000);
  out.activeSms = await page.evaluate(() => ({
    text: document.body.innerText.replace(/\s+/g, " ").slice(0, 600),
  }));
  await page.screenshot({ path: "qa-active-sms.png" });

  out.errors = errors.slice(0, 15);
  return out;
}
