export default async function run(page, ui) {
  const responses = [];
  page.on("response", (r) => {
    if (r.status() >= 400 || r.url().includes(":3001")) {
      responses.push({ status: r.status(), url: r.url().slice(0, 150) });
    }
  });

  // Login
  await ui.fill('@e6', "mousa.mc13@gmail.com");
  await ui.fill('@e7', "Super#2004");
  await ui.click('@e9');
  await page.waitForTimeout(5000);

  await page.goto("http://localhost:3000/pos");
  await page.waitForTimeout(5000);

  // The POS may render a product grid; try to find product cards/buttons
  const snap = await ui.snapshot();
  const lines = snap.split("\n");
  const products = lines.filter((l) => /button/.test(l)).slice(0, 40);
  return { url: page.url(), online: await page.evaluate(() => navigator.onLine), buttons: products, responses };
}
