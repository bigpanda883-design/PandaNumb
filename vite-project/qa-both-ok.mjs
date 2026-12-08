export default async function run(page) {
  const out = {};
  await page.setViewportSize({ width: 1440, height: 1000 });

  for (const service of ["whatsapp", "telegram"]) {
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

    const started = Date.now();
    await page.goto(`http://localhost:5173/buy/${service}`);
    // Wait until the service list is actually interactive.
    await page.waitForFunction(
      () =>
        document.querySelectorAll(".service-card-skeleton").length === 0 &&
        document.querySelectorAll(".service-card").length > 0,
      { timeout: 40000 },
    );
    out[`${service}CatalogueMs`] = Date.now() - started;

    await page.evaluate(() => {
      const btn = [...document.querySelectorAll("button")].find((b) =>
        /maybe later/i.test(b.innerText),
      );
      btn?.click();
      document.querySelector('[aria-label="Close announcement"]')?.click();
    });
    await page.waitForTimeout(400);

    await page.evaluate(() => {
      [...document.querySelectorAll("button")]
        .find((b) => /nigeria/i.test(b.innerText))
        ?.click();
    });
    await page.waitForFunction(
      () => !/Checking provider inventory/i.test(document.body.innerText),
      { timeout: 40000 },
    );
    await page.waitForTimeout(500);

    out[service] = await page.evaluate(() => {
      const text = document.body.innerText.replace(/\s+/g, " ");
      const confirm = [...document.querySelectorAll("button")].find((b) =>
        /confirm purchase/i.test(b.innerText),
      );
      return {
        step: (text.match(/Step \d of \d[^·]*·[^\n]*/) || [])[0]?.slice(0, 34),
        stock: (text.match(/Available stock\s*([^W]{0,22})/i) || [])[1]?.trim(),
        total: (text.match(/Total\s*(₦[\d,]+)/) || [])[1],
        confirm: confirm?.innerText.replace(/\s+/g, " ").trim() ?? null,
        disabled: confirm?.disabled ?? null,
      };
    });
    await page.screenshot({ path: `qa-ok-${service}.png` });
  }
  return out;
}
