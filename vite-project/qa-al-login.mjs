// QA helper: log in through the real API and write the session exactly where
// authStorage.js keeps it (sessionStorage), so page loads start signed in.
export default async function run(page) {
  await page.goto("http://localhost:5173/login");
  await page.waitForTimeout(800);
  const result = await page.evaluate(async () => {
    const response = await fetch("/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "qa-buyer@panda.test",
        password: "PandaQa!2026",
      }),
    });
    const data = await response.json();
    if (!response.ok || !data?.token)
      return { ok: false, status: response.status, data };
    sessionStorage.setItem(
      "panda-numbers-auth",
      JSON.stringify({ ...data.user, balanceUpdatedAt: Date.now() }),
    );
    sessionStorage.setItem("panda-numbers-auth-token", data.token);
    return { ok: true, user: data.user.email, role: data.user.role };
  });
  return result;
}
