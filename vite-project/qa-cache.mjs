export default async function run(page) {
  await page.goto("http://localhost:5173/login");
  await page.waitForTimeout(600);

  return await page.evaluate(async () => {
    const keys = Object.keys(localStorage);
    const catKey = keys.find((k) => /catalog|price/i.test(k));
    let cached = null;
    if (catKey) {
      try {
        const parsed = JSON.parse(localStorage.getItem(catKey));
        const data = parsed?.data || parsed;
        cached = {
          key: catKey,
          countries: data?.countries
            ? Object.keys(data.countries).length
            : null,
          nigeria: data?.countries?.nigeria
            ? Object.keys(data.countries.nigeria.services || {}).length
            : null,
          fetchedAt: data?.fetchedAt,
        };
      } catch (e) {
        cached = { key: catKey, error: String(e.message) };
      }
    }
    return {
      keys: keys.slice(0, 15),
      catKey,
      cached,
      cachedRawSize: catKey ? localStorage.getItem(catKey).length : 0,
      quota: (() => {
        try {
          let total = 0;
          for (const k of keys) total += (localStorage.getItem(k) || "").length;
          return total;
        } catch {
          return "err";
        }
      })(),
    };
  });
}
