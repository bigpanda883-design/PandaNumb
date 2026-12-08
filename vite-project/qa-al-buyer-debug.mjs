export default async function run(page, ui) {
  const steps = [];
  await page.setViewportSize({ width: 1440, height: 950 });

  await page
    .getByRole("textbox", { name: "Email" })
    .first()
    .fill("qa-buyer@panda.test");
  await page
    .getByLabel("Password", { exact: false })
    .first()
    .fill("PandaQa!2026");
  await page
    .getByRole("button", { name: /^Login$/ })
    .first()
    .click();
  await page.waitForTimeout(3000);
  steps.push(["after login", page.url()]);

  await page.goto("http://localhost:5173/active-logs");
  await page.waitForTimeout(3500);
  steps.push(["url", page.url()]);
  steps.push([
    "page heading",
    await page
      .locator("h1")
      .first()
      .innerText()
      .catch(() => "NONE"),
  ]);
  steps.push(["cards", await page.locator(".al-product-card").count()]);
  steps.push([
    "state text",
    await page
      .locator(".al-state")
      .innerText()
      .catch(() => "no-state"),
  ]);
  steps.push([
    "hero",
    await page
      .locator(".al-hero-copy h1")
      .innerText()
      .catch(() => "no-hero"),
  ]);
  steps.push([
    "api probe",
    await page.evaluate(async () => {
      const r = await fetch("/api/marketplace/products", {
        headers: {
          Authorization:
            "Bearer " + sessionStorage.getItem("panda-numbers-auth-token"),
        },
      });
      const j = await r.json();
      return {
        status: r.status,
        items: j.items?.length,
        sample: j.items?.[0]?.name,
      };
    }),
  ]);
  await page.screenshot({ path: "qa-al-buyer-debug.png", fullPage: true });
  return { steps };
}
