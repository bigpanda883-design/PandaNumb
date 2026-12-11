export default async function run(page, ui) {
  await page.goto("http://127.0.0.1:5173/login", { waitUntil: "networkidle" });
  await page.waitForTimeout(1200);
  const email = page.locator('input[type="email"]').first();
  const pass = page.locator('input[type="password"]').first();
  await email.click();
  await email.pressSequentially("qa.provider.1796911991142@example.com", { delay: 10 });
  await pass.click();
  await pass.pressSequentially("PandA#1234", { delay: 10 });
  const values = await page.locator("input").evaluateAll((els) =>
    els.map((e) => ({ type: e.type, value: e.value })),
  );
  const loginResp = page.waitForResponse((r) => r.url().includes("/api/auth/login"), { timeout: 20000 }).catch(() => null);
  await page.getByRole("button", { name: /^Login$/ }).first().click();
  const resp = await loginResp;
  await page.waitForTimeout(3000);
  return {
    values,
    loginStatus: resp ? resp.status() : "no response",
    loginBody: resp ? (await resp.text()).slice(0, 300) : null,
    url: page.url(),
    toasts: await page.locator("[class*=toast], [role=alert]").allTextContents().catch(() => []),
  };
}
