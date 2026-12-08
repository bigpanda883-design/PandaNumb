export default async function run(page) {
  const out = { steps: [] };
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

  const before = await page.evaluate(async () => {
    const r = await fetch("/api/wallet/balance", {
      headers: {
        Authorization:
          "Bearer " + sessionStorage.getItem("panda-numbers-auth-token"),
      },
    });
    return (await r.json()).balance;
  });
  out.balanceBefore = before;

  await page.goto("http://localhost:5173/buy/whatsapp");
  // Wait for the catalogue, however long it takes.
  await page.waitForFunction(
    () => document.querySelectorAll(".service-card-skeleton").length === 0,
    { timeout: 60000 },
  );
  out.steps.push("catalogue loaded");

  await page.evaluate(() => {
    [...document.querySelectorAll("button")]
      .find((b) => /maybe later/i.test(b.innerText))
      ?.click();
    document.querySelector('[aria-label="Close announcement"]')?.click();
  });
  await page.waitForTimeout(500);

  // Step 2 -> pick Nigeria
  const countryClicked = await page.evaluate(() => {
    const btn = [...document.querySelectorAll("button")].find((b) =>
      /nigeria/i.test(b.innerText),
    );
    if (!btn) return null;
    btn.click();
    return btn.innerText.replace(/\s+/g, " ").trim().slice(0, 50);
  });
  out.steps.push(`country: ${countryClicked}`);

  await page.waitForFunction(
    () => !/Checking provider inventory/i.test(document.body.innerText),
    { timeout: 45000 },
  );
  await page.waitForTimeout(800);

  out.beforeBuy = await page.evaluate(() => {
    const t = document.body.innerText.replace(/\s+/g, " ");
    const btn = [...document.querySelectorAll("button")].find((b) =>
      /confirm purchase/i.test(b.innerText),
    );
    return {
      step: (t.match(/Step \d of \d/) || [])[0],
      stock: (t.match(/Available stock\s*([^W]{0,20})/i) || [])[1]?.trim(),
      total: (t.match(/Total\s*(₦[\d,]+)/) || [])[1],
      confirm: btn?.innerText.replace(/\s+/g, " ").trim(),
      disabled: btn?.disabled,
    };
  });

  if (out.beforeBuy.disabled) {
    out.steps.push("confirm button DISABLED - stopping");
    return out;
  }

  // The actual purchase.
  await page.locator(".confirm-submit-btn").click();
  await page.waitForTimeout(12000);

  out.after = await page.evaluate(() => ({
    url: location.pathname,
    text: document.body.innerText.replace(/\s+/g, " ").slice(0, 320),
    numberVisible: Boolean(document.body.innerText.match(/\+?\d{8,15}/)),
  }));

  out.balanceAfter = await page.evaluate(async () => {
    const r = await fetch("/api/wallet/balance", {
      headers: {
        Authorization:
          "Bearer " + sessionStorage.getItem("panda-numbers-auth-token"),
      },
    });
    return (await r.json()).balance;
  });

  await page.screenshot({ path: "qa-purchase-result.png" });
  return out;
}
