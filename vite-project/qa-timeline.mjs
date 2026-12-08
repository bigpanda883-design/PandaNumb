export default async function run(page) {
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

  let stockResponses = 0;
  page.on("response", (r) => {
    if (
      r.url().includes("/api/sms/status") ||
      r.url().includes("/api/sms/stock")
    )
      stockResponses += 1;
  });

  await page.goto("http://localhost:5173/buy/whatsapp");
  await page.waitForTimeout(3000);
  await page.evaluate(() =>
    document.querySelector('[aria-label="Close announcement"]')?.click(),
  );
  await page.waitForTimeout(400);
  const before = stockResponses;

  await page.evaluate(() => {
    [...document.querySelectorAll("button")]
      .find((b) => /^Nigeria/i.test(b.innerText.trim()))
      ?.click();
  });

  const timeline = [];
  for (let i = 0; i < 12; i += 1) {
    await page.waitForTimeout(1000);
    const s = await page.evaluate(() => {
      const t = document.body.innerText.replace(/\s+/g, " ");
      const m = t.match(/Available stock\s*([^W]{0,40})/i);
      return {
        stock: (m ? m[1] : "").trim().slice(0, 40),
        buyBtn: !!document.querySelector("[class*=confirm] button"),
      };
    });
    timeline.push(`${i + 1}s: stock="${s.stock}"`);
  }

  return { stockCalls: stockResponses - before, timeline };
}
