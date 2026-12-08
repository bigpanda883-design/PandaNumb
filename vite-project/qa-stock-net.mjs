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

  const calls = [];
  page.on("request", (r) => {
    if (r.url().includes("/api/sms/"))
      calls.push(`REQ ${r.url().replace("http://localhost:5173", "")}`);
  });
  page.on("response", async (r) => {
    if (r.url().includes("/api/sms/stock")) {
      let body = "";
      try {
        body = (await r.text()).slice(0, 160);
      } catch {
        body = "<unreadable>";
      }
      calls.push(
        `RES ${r.status()} ${r.url().replace("http://localhost:5173", "")} :: ${body}`,
      );
    }
  });

  await page.goto("http://localhost:5173/buy/whatsapp");
  await page.waitForTimeout(3000);
  await page.evaluate(() =>
    document.querySelector('[aria-label="Close announcement"]')?.click(),
  );
  await page.waitForTimeout(400);

  await page.evaluate(() => {
    const btn = [...document.querySelectorAll("button")].find((b) =>
      /^Nigeria/i.test(b.innerText.trim()),
    );
    btn?.click();
  });
  await page.waitForTimeout(6000);

  const after = await page.evaluate(() => {
    const text = document.body.innerText.replace(/\s+/g, " ");
    return {
      stillChecking: /Checking provider inventory/i.test(text),
      stockText: (text.match(/Available stock[^T]{0,60}/i) || [])[0],
      buttons: [...document.querySelectorAll("button")]
        .map((b) => b.innerText.replace(/\s+/g, " ").trim())
        .filter(Boolean)
        .slice(0, 8),
    };
  });

  return { calls, after };
}
