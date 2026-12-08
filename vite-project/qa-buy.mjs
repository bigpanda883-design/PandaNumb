export default async function run(page) {
  const out = {};
  await page.setViewportSize({ width: 1440, height: 950 });
  await page.goto("http://localhost:5173/login");
  await page.waitForTimeout(600);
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

  await page.goto("http://localhost:5173/buy");
  await page.waitForTimeout(3000);
  await page.evaluate(() =>
    document.querySelector('[aria-label="Close announcement"]')?.click(),
  );
  await page.waitForTimeout(600);

  out.initial = await page.evaluate(() => ({
    url: location.href,
    h1: document.querySelector("h1")?.innerText,
    buttons: [...document.querySelectorAll("button")]
      .map((b) => b.innerText.trim())
      .filter(Boolean)
      .slice(0, 20),
    countryCards: document.querySelectorAll("[class*=country]").length,
    bodyText: document.body.innerText.replace(/\s+/g, " ").slice(0, 400),
  }));
  await page.screenshot({ path: "qa-buy-step1.png" });

  // Click a service (WhatsApp) then a country.
  const serviceTry = await page.evaluate(() => {
    const el = [...document.querySelectorAll("button, a")].find((b) =>
      /whatsapp/i.test(b.innerText),
    );
    if (el) {
      el.click();
      return el.innerText.trim();
    }
    return null;
  });
  out.serviceClicked = serviceTry;
  await page.waitForTimeout(2500);
  await page.screenshot({ path: "qa-buy-step2.png" });

  out.afterService = await page.evaluate(() => ({
    url: location.href,
    h1: document.querySelector("h1")?.innerText,
    countryCount: document.querySelectorAll("[class*=country]").length,
    text: document.body.innerText.replace(/\s+/g, " ").slice(0, 500),
  }));

  const countryTry = await page.evaluate(() => {
    const el = [
      ...document.querySelectorAll("button, a, li, div[role=button]"),
    ].find((b) =>
      /nigeria|usa|united states|canada|ghana/i.test(b.innerText || ""),
    );
    if (el) {
      el.click();
      return (el.innerText || "").trim().slice(0, 60);
    }
    return null;
  });
  out.countryClicked = countryTry;
  await page.waitForTimeout(2500);
  await page.screenshot({ path: "qa-buy-step3.png" });
  out.afterCountry = await page.evaluate(() => ({
    url: location.href,
    h1: document.querySelector("h1")?.innerText,
    text: document.body.innerText.replace(/\s+/g, " ").slice(0, 600),
  }));

  return out;
}
