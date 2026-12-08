export default async function run(page) {
  const out = {};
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

  out.balanceBefore = await page.evaluate(
    async () =>
      (
        await (
          await fetch("/api/wallet/balance", {
            headers: {
              Authorization:
                "Bearer " + sessionStorage.getItem("panda-numbers-auth-token"),
            },
          })
        ).json()
      ).balance,
  );

  await page.goto("http://localhost:5173/buy/whatsapp");
  await page.waitForFunction(
    () => document.querySelectorAll(".service-card-skeleton").length === 0,
    { timeout: 60000 },
  );
  out.catalogueLoaded = true;

  await page.evaluate(() => {
    [...document.querySelectorAll("button")]
      .find((b) => /maybe later/i.test(b.innerText))
      ?.click();
    document.querySelector('[aria-label="Close announcement"]')?.click();
  });
  await page.waitForTimeout(600);

  out.countryCount = await page.evaluate(
    () => document.querySelectorAll(".country-card").length,
  );

  const picked = await page.evaluate(() => {
    const btn = [...document.querySelectorAll(".country-card")].find((b) =>
      /nigeria/i.test(b.innerText),
    );
    if (!btn) return null;
    btn.click();
    return btn.innerText.replace(/\s+/g, " ").trim().slice(0, 60);
  });
  out.pickedCountry = picked;

  await page.waitForFunction(
    () => !/Checking provider inventory/i.test(document.body.innerText),
    { timeout: 45000 },
  );
  await page.waitForTimeout(800);

  out.confirmState = await page.evaluate(() => {
    const t = document.body.innerText.replace(/\s+/g, " ");
    const btn = document.querySelector(".confirm-submit-btn");
    return {
      stock: (t.match(/Available stock\s*([^W]{0,20})/i) || [])[1]?.trim(),
      total: (t.match(/Total\s*(₦[\d,]+)/) || [])[1],
      button: btn?.innerText.replace(/\s+/g, " ").trim(),
      disabled: btn?.disabled,
    };
  });

  if (!out.confirmState.disabled) {
    const respPromise = page.waitForResponse(
      (r) => r.url().includes("/api/numbers/purchase"),
      { timeout: 60000 },
    );
    await page.locator(".confirm-submit-btn").click();
    const resp = await respPromise;
    out.purchaseStatus = resp.status();
    try {
      out.purchaseBody = (await resp.text()).slice(0, 400);
    } catch {
      out.purchaseBody = "<unreadable>";
    }
    await page.waitForTimeout(6000);
    out.afterUrl = page.url();
    out.afterText = await page.evaluate(() =>
      document.body.innerText.replace(/\s+/g, " ").slice(0, 260),
    );
  }

  out.balanceAfter = await page.evaluate(
    async () =>
      (
        await (
          await fetch("/api/wallet/balance", {
            headers: {
              Authorization:
                "Bearer " + sessionStorage.getItem("panda-numbers-auth-token"),
            },
          })
        ).json()
      ).balance,
  );

  await page.screenshot({ path: "qa-purchase-final.png" });
  return out;
}
