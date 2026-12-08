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

  const timeline = [];
  await page.goto("http://localhost:5173/buy/whatsapp");
  for (let i = 1; i <= 14; i += 1) {
    await page.waitForTimeout(1000);
    const s = await page.evaluate(() => {
      const t = document.body.innerText.replace(/\s+/g, " ");
      return {
        step: (t.match(/Step \d of \d/) || [])[0],
        loading: /Loading services/i.test(t),
        skeleton: document.querySelectorAll("[class*=skeleton]").length,
        buttons: document.querySelectorAll("button").length,
      };
    });
    timeline.push(
      `${i}s ${s.step ?? "-"} loading=${s.loading} skeleton=${s.skeleton}`,
    );
    if (!s.loading && s.step === "Step 1 of 3") break;
  }

  const listing = await page.evaluate(() => ({
    step: (document.body.innerText.match(/Step \d of \d[^\n]*/) || [])[0],
    serviceButtons: [...document.querySelectorAll("button")]
      .map((b) => b.innerText.replace(/\s+/g, " ").trim().slice(0, 30))
      .filter(Boolean)
      .slice(0, 12),
  }));

  await page.screenshot({ path: "qa-wa-timeline.png" });
  return { timeline, listing };
}
