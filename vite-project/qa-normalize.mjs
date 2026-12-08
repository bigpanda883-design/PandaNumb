export default async function run(page) {
  await page.goto("http://localhost:5173/login");
  await page.waitForTimeout(600);

  return await page.evaluate(async () => {
    const mod = await import("/src/services/accPrices.js");
    const raw = await (await fetch("/api/prices")).json();
    const out = {
      rawCountries: Object.keys(raw.countries || {}).length,
      nigeriaRaw: raw.countries?.nigeria
        ? Object.keys(raw.countries.nigeria)
        : null,
    };
    try {
      const cat = await mod.fetchCatalogue({ force: true });
      out.normalizedCountries = Object.keys(cat.countries || {}).length;
      const ng = cat.countries?.nigeria;
      out.nigeriaServices = ng ? Object.keys(ng.services).length : "none";
      out.sample = ng ? Object.values(ng.services)[0] : null;
      out.serviceIds = (cat.serviceIds || []).slice(0, 8);
    } catch (e) {
      out.error = String(e?.message || e);
    }
    return out;
  });
}
