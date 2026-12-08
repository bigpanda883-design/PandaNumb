export default async function run(page) {
  const out = {};
  await page.setViewportSize({ width: 1440, height: 950 });

  // ---- admin sidebar divider ----
  await page.goto("http://localhost:5173/login");
  await page.waitForTimeout(400);
  await page.evaluate(async () => {
    const r = await fetch("/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "qa-admin@panda.test",
        password: "PandaQa!2026",
      }),
    });
    const d = await r.json();
    sessionStorage.setItem("panda-numbers-auth", JSON.stringify(d.user));
    sessionStorage.setItem("panda-numbers-auth-token", d.token);
  });
  await page.goto("http://localhost:5173/admin/dashboard");
  await page.waitForTimeout(2500);
  out.adminBrand = await page.evaluate(() => {
    const b = document.querySelector(".admin-side-brand");
    const cs = getComputedStyle(b);
    return {
      borderBottomWidth: cs.borderBottomWidth,
      borderBottomStyle: cs.borderBottomStyle,
    };
  });
  await page.screenshot({ path: "qa-admin-nodivider.png" });

  // ---- buy loading state is explained ----
  await page.evaluate(async () => {
    sessionStorage.clear();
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
  await page.waitForTimeout(900);
  out.loadingState = await page.evaluate(() => {
    const t = document.body.innerText.replace(/\s+/g, " ");
    return {
      explains:
        /Loading the price catalogue|Preparing the price catalogue/i.test(t),
      snippet: (t.match(/(Loading|Preparing) the price catalogue[^.]{0,60}/i) ||
        [])[0],
    };
  });
  await page.screenshot({ path: "qa-buy-loading.png" });

  return out;
}
