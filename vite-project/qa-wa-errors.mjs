export default async function run(page) {
  const consoleMsgs = [];
  const failures = [];
  const requests = [];
  page.on("console", (m) => {
    if (["error", "warning"].includes(m.type()))
      consoleMsgs.push(`${m.type()}: ${m.text().slice(0, 300)}`);
  });
  page.on("pageerror", (e) =>
    consoleMsgs.push(`PAGEERROR: ${String(e).slice(0, 300)}`),
  );
  page.on("requestfailed", (r) =>
    failures.push(`${r.url().slice(0, 100)} :: ${r.failure()?.errorText}`),
  );
  page.on("request", (r) => {
    if (r.resourceType() === "fetch" || r.resourceType() === "xhr") {
      requests.push(r.url().replace("http://localhost:5173", ""));
    }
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

  requests.length = 0;
  failures.length = 0;
  await page.goto("http://localhost:5173/buy/whatsapp");
  await page.waitForTimeout(15000);

  const dom = await page.evaluate(() => ({
    skeletons: document.querySelectorAll(".service-card-skeleton").length,
    step: (document.body.innerText.match(/Step \d of \d[^\n]*/) || [])[0],
  }));

  return { requests, failures, consoleMsgs: consoleMsgs.slice(0, 8), dom };
}
