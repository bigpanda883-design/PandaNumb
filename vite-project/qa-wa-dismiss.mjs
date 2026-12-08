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
  await page.waitForTimeout(2500);

  // Dismiss the help popup properly, then wait for the catalogue.
  const dismissed = await page.evaluate(() => {
    const btn = [...document.querySelectorAll("button")].find((b) =>
      /maybe later/i.test(b.innerText),
    );
    if (btn) {
      btn.click();
      return "clicked Maybe later";
    }
    return "no popup";
  });

  let loaded = true;
  try {
    await page.waitForFunction(
      () => !/Loading services/i.test(document.body.innerText),
      {
        timeout: 30000,
      },
    );
  } catch {
    loaded = false;
  }
  await page.waitForTimeout(500);

  const listing = await page.evaluate(() => ({
    step: (document.body.innerText.match(/Step \d of \d[^\n]*/) || [])[0],
    services: [...document.querySelectorAll("button")]
      .map((b) => b.innerText.replace(/\s+/g, " ").trim())
      .filter((t) => t && t.length < 30)
      .slice(0, 12),
    skeletons: document.querySelectorAll("[class*=skeleton]").length,
  }));

  await page.screenshot({ path: "qa-wa-after-dismiss.png" });
  return { dismissed, loaded, listing };
}
