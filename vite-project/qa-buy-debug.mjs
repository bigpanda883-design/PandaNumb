export default async function run(page) {
  const logs = [];
  page.on("console", (m) => {
    if (m.type() === "error" || m.type() === "warning")
      logs.push(m.text().slice(0, 200));
  });
  page.on("requestfailed", (r) =>
    logs.push(`FAILED ${r.url().slice(0, 120)} ${r.failure()?.errorText}`),
  );

  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto("http://localhost:5173/login");
  await page.waitForTimeout(500);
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

  // WhatsApp -> choose a country
  await page.goto("http://localhost:5173/buy/whatsapp");
  await page.waitForTimeout(3500);
  await page.evaluate(() =>
    document.querySelector('[aria-label="Close announcement"]')?.click(),
  );
  await page.waitForTimeout(500);

  const step1 = await page.evaluate(() => ({
    h1: document.querySelector("h1")?.innerText,
    countryBtns: [...document.querySelectorAll("button")]
      .map((b) => b.innerText.replace(/\s+/g, " ").trim())
      .filter(Boolean)
      .slice(0, 12),
  }));

  // Click the first real country button
  const clicked = await page.evaluate(() => {
    const btn = [...document.querySelectorAll("button")].find(
      (b) => /\+?\d{1,4}/.test(b.innerText) && b.innerText.length < 40,
    );
    if (!btn) return null;
    const label = btn.innerText.replace(/\s+/g, " ").trim();
    btn.click();
    return label;
  });
  await page.waitForTimeout(4000);

  const step2 = await page.evaluate(() => ({
    h1: document.querySelector("h1")?.innerText,
    body: document.body.innerText.replace(/\s+/g, " ").slice(0, 700),
    buyBtn: [...document.querySelectorAll("button")]
      .map((b) => b.innerText.trim())
      .filter((t) => /buy|purchase/i.test(t)),
    checking: /checking provider inventory/i.test(document.body.innerText),
  }));

  await page.screenshot({ path: "qa-buy-debug.png", fullPage: true });
  return { step1, clicked, step2, logs: logs.slice(0, 12) };
}
