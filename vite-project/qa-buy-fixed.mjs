export default async function run(page) {
  await page.setViewportSize({ width: 1440, height: 1000 });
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

  await page.goto("http://localhost:5173/buy/whatsapp");
  await page.waitForTimeout(3000);
  await page.evaluate(() =>
    document.querySelector('[aria-label="Close announcement"]')?.click(),
  );
  await page.waitForTimeout(400);

  await page.evaluate(() => {
    [...document.querySelectorAll("button")]
      .find((b) => /^Nigeria/i.test(b.innerText.trim()))
      ?.click();
  });
  await page.waitForFunction(
    () => !/Checking provider inventory/i.test(document.body.innerText),
    { timeout: 25000 },
  );
  await page.waitForTimeout(1000);

  const out = await page.evaluate(() => {
    const confirmBtn = [...document.querySelectorAll("button")].find((b) =>
      /Confirm purchase/i.test(b.innerText),
    );
    const text = document.body.innerText.replace(/\s+/g, " ");
    return {
      offerRow: (text.match(/Offer\s+([^A-Z]{0,30})/i) || [])[1]?.trim(),
      stock: (text.match(/Available stock\s*([^W]{0,30})/i) || [])[1]?.trim(),
      total: (text.match(/Total\s*(₦[\d,]+)/) || [])[1],
      confirmButton: confirmBtn
        ? confirmBtn.innerText.replace(/\s+/g, " ").trim()
        : null,
      confirmDisabled: confirmBtn ? confirmBtn.disabled : null,
    };
  });

  await page.evaluate(() =>
    document
      .querySelector(".confirm-submit-btn")
      ?.scrollIntoView({ block: "center" }),
  );
  await page.waitForTimeout(400);
  await page.screenshot({ path: "qa-buy-fixed.png" });
  return out;
}
