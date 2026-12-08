export default async function run(page) {
  const results = {};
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

    await page.goto(`http://localhost:5173/buy/${service}`);
    await page.waitForTimeout(3000);
    await page.evaluate(() =>
      document.querySelector('[aria-label="Close announcement"]')?.click(),
    );
    await page.waitForTimeout(400);

    await page.evaluate(() => {
      [...document.querySelectorAll("button")]
        .find((b) => /nigeria/i.test(b.innerText))
        ?.click();
    });

    // Wait for the REAL answer, however long the provider takes.
    let resolved = true;
    try {
      await page.waitForFunction(
        () => !/Checking provider inventory/i.test(document.body.innerText),
        { timeout: 30000 },
      );
    } catch {
      resolved = false;
    }
    await page.waitForTimeout(600);

    results[service] = await page.evaluate((wasResolved) => {
      const text = document.body.innerText.replace(/\s+/g, " ");
      const confirm = [...document.querySelectorAll("button")].find((b) =>
        /confirm purchase/i.test(b.innerText),
      );
      return {
        resolved: wasResolved,
        stock: (text.match(/Available stock\s*([^W]{0,24})/i) || [])[1]?.trim(),
        total: (text.match(/Total\s*(₦[\d,]+)/) || [])[1],
        confirm: confirm ? confirm.innerText.replace(/\s+/g, " ").trim() : null,
        disabled: confirm ? confirm.disabled : null,
      };
    }, resolved);

    await page.screenshot({ path: `qa-final-${service}.png` });
  }

  return results;
}
