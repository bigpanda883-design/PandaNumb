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
  await page.waitForTimeout(3500);
  await page.evaluate(() =>
    document.querySelector('[aria-label="Close announcement"]')?.click(),
  );
  await page.waitForTimeout(500);

  const listing = await page.evaluate(() => {
    const step = (document.body.innerText.match(/Step \d of \d[^\n]*/) ||
      [])[0];
    return {
      step,
      buttons: [...document.querySelectorAll("button")]
        .map((b) => b.innerText.replace(/\s+/g, " ").trim().slice(0, 40))
        .filter(Boolean)
        .slice(0, 25),
    };
  });

  // Click Nigeria by its accessible label, then wait for step 3.
  const clicked = await page.evaluate(() => {
    const btn = [...document.querySelectorAll("button")].find((b) =>
      /nigeria/i.test(b.innerText),
    );
    if (!btn) return null;
    btn.click();
    return btn.innerText.replace(/\s+/g, " ").trim().slice(0, 40);
  });
  await page.waitForTimeout(1500);

  const after = await page.evaluate(() => ({
    step: (document.body.innerText.match(/Step \d of \d[^\n]*/) || [])[0],
    buttons: [...document.querySelectorAll("button")]
      .map((b) => b.innerText.replace(/\s+/g, " ").trim().slice(0, 40))
      .filter(Boolean)
      .slice(0, 20),
  }));

  return { listing, clicked, after };
}
