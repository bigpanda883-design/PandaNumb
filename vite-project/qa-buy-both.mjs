export default async function run(page) {
  const results = {};
  await page.setViewportSize({ width: 1440, height: 1000 });

  const login = async () => {
    await page.goto("http://localhost:5173/login");
    await page.waitForTimeout(400);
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
  };

  for (const service of ["whatsapp", "telegram"]) {
    await login();
    await page.goto(`http://localhost:5173/buy/${service}`);
    await page.waitForTimeout(3200);
    await page.evaluate(() =>
      document.querySelector('[aria-label="Close announcement"]')?.click(),
    );
    await page.waitForTimeout(500);

    const step2 = await page.evaluate(() => ({
      step: (document.body.innerText.match(/Step \d of \d[^\n]*/) || [])[0],
      heading: document.querySelector("h1")?.innerText,
    }));

    const clicked = await page.evaluate(() => {
      const btn = [...document.querySelectorAll("button")].find((b) =>
        /nigeria/i.test(b.innerText),
      );
      if (!btn) return null;
      btn.click();
      return btn.innerText.replace(/\s+/g, " ").trim().slice(0, 40);
    });
    await page.waitForTimeout(5000);

    const step3 = await page.evaluate(() => {
      const text = document.body.innerText.replace(/\s+/g, " ");
      const confirm = [...document.querySelectorAll("button")].find((b) =>
        /confirm purchase/i.test(b.innerText),
      );
      return {
        step: (text.match(/Step \d of \d[^\n]*/) || [])[0],
        stock: (text.match(/Available stock\s*([^W]{0,26})/i) || [])[1]?.trim(),
        total: (text.match(/Total\s*(₦[\d,]+)/) || [])[1],
        offer: (text.match(/Offer\s+([A-Za-z][^₦]{0,26})/) || [])[1]?.trim(),
        confirm: confirm ? confirm.innerText.replace(/\s+/g, " ").trim() : null,
        confirmDisabled: confirm ? confirm.disabled : null,
        unavailable: /Inventory unavailable|not available in/i.test(text),
      };
    });

    await page.screenshot({ path: `qa-buy-${service}.png` });
    results[service] = { step2, clicked, step3 };
  }

  return results;
}
