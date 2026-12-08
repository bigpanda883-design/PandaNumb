export default async function run(page) {
  const net = [];
  page.on("response", async (r) => {
    if (r.url().includes("/api/")) {
      let len = "";
      try {
        len = String((await r.text()).length);
      } catch {
        len = "?";
      }
      net.push(
        `${r.status()} ${r.url().replace("http://localhost:5173", "")} len=${len}`,
      );
    }
  });
  page.on("requestfailed", (r) => {
    if (r.url().includes("/api/"))
      net.push(
        `FAILED ${r.url().replace("http://localhost:5173", "")} ${r.failure()?.errorText}`,
      );
  });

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

  net.length = 0;
  await page.goto("http://localhost:5173/buy/whatsapp");
  await page.waitForTimeout(12000);

  const dom = await page.evaluate(() => ({
    probe: document.body.innerText.replace(/\s+/g, " ").slice(0, 200),
    cardCount: document.querySelectorAll(".service-card").length,
    skeletons: document.querySelectorAll(".service-card-skeleton").length,
    cachedCatalogue: Boolean(localStorage.getItem("panda-numbers-catalogue")),
    lsKeys: Object.keys(localStorage).slice(0, 12),
  }));

  return { net: net.slice(0, 14), dom };
}
