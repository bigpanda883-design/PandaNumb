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

  await page.goto("http://localhost:5173/buy/whatsapp");
  await page.waitForTimeout(3200);
  await page.evaluate(() =>
    document.querySelector('[aria-label="Close announcement"]')?.click(),
  );
  await page.waitForTimeout(500);

  // Nigeria returns real stock - this is the happy path.
  const clicked = await page.evaluate(() => {
    const btn = [...document.querySelectorAll("button")].find((b) =>
      /^Nigeria/i.test(b.innerText.trim()),
    );
    if (!btn) return null;
    btn.click();
    return btn.innerText.trim();
  });
  await page.waitForTimeout(5000);

  const state = await page.evaluate(() => {
    const buy = [...document.querySelectorAll("button")].find(
      (b) => /confirm|buy|purchase/i.test(b.innerText) && !b.disabled,
    );
    const text = document.body.innerText.replace(/\s+/g, " ");
    return {
      clickedCountry: null,
      stockLine: (text.match(
        /Available stock[^.]*?(\d[\d,]*|Inventory unavailable|Checking[^.]*)/i,
      ) || [])[0]?.slice(0, 90),
      inventoryUnavailable: /Inventory unavailable/i.test(text),
      buyButton: buy ? buy.innerText.trim() : null,
      buyDisabled: buy ? buy.disabled : null,
      totalLine: (text.match(/Total ₦[\d,.]+/i) || [])[0],
    };
  });
  await page.screenshot({ path: "qa-buy-nigeria.png", fullPage: true });
  return { clicked, state };
}
