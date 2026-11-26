export default async function run(page) {
  await page.goto("http://localhost:3000/auth");
  await page.waitForLoadState("domcontentloaded");
  await page.waitForTimeout(3000);
  // dismiss welcome tour
  const skip = page.getByRole("button", { name: "تخطي الجولة" });
  if (await skip.count()) await skip.click({ timeout: 3000 }).catch(() => { });
  // switch to email tab
  await page.getByRole("button", { name: "البريد" }).click({ timeout: 10000 });
  await page.waitForSelector('input[type="email"]', { timeout: 10000 });
  for (let i = 0; i < 2; i++) {
    await page.fill('input[type="email"]', "mousa.mc13@gmail.com");
    await page.fill('input[type="password"]', "Super#2004");
    await page.locator('button[type="submit"]').last().click({ timeout: 10000 });
    await page.waitForTimeout(4000);
    if (await page.evaluate(() => !location.pathname.includes("auth"))) break;
  }
  await page.waitForFunction(() => !location.pathname.includes("auth"), null, { timeout: 20000 }).catch(() => { });

  const responses = [];
  page.on("response", (r) => {
    if (r.status() >= 400 || r.url().includes(":3001")) {
      responses.push({ status: r.status(), url: r.url().slice(0, 150) });
    }
  });

  await page.goto("http://localhost:3000/pos");
  await page.waitForTimeout(8000);
  const text = await page.evaluate(() => document.body.innerText.slice(0, 3000));
  return {
    url: page.url(),
    online: await page.evaluate(() => navigator.onLine),
    posText: text,
    responses: responses.slice(0, 25),
  };
}
