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
  // Wait for the real stock answer instead of guessing.
  await page.waitForFunction(
    () => !/Checking provider inventory/i.test(document.body.innerText),
    { timeout: 20000 },
  );
  await page.waitForTimeout(800);

  const state = await page.evaluate(() => {
    const buttons = [...document.querySelectorAll("button")];
    return {
      buttons: buttons
        .map((b) => ({
          text: b.innerText.replace(/\s+/g, " ").trim().slice(0, 46),
          disabled: b.disabled,
        }))
        .filter((b) => b.text),
      body: document.body.innerText.replace(/\s+/g, " ").slice(0, 420),
    };
  });
  await page.screenshot({ path: "qa-buy-confirm.png", fullPage: true });
  return state;
}
