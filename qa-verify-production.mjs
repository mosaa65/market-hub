export default async function run(page) {
  // Pre-seed: skip welcome tour before app scripts run.
  await page.addInitScript(() => localStorage.setItem("vortex_welcome_seen", "true"));
  await page.goto("http://localhost:3000/auth");
  await page.waitForLoadState("domcontentloaded");
  await page.waitForTimeout(2000);

  // Switch to the email login tab.
  await page.getByRole("button", { name: "البريد الإلكتروني" }).click({ timeout: 10000 });
  await page.waitForSelector('input[type="email"]', { timeout: 10000 });
  await page.fill('input[type="email"]', "mousa.mc13@gmail.com");
  await page.fill("#login-email-password", "Mm0534035aborak");
  await page.getByRole("button", { name: /تسجيل الدخول بالبريد/ }).click({ timeout: 10000 });

  // Wait until we leave the auth page (successful login redirects).
  await page.waitForFunction(() => !location.pathname.includes("auth"), null, { timeout: 20000 }).catch(() => { });
  await page.waitForTimeout(3000);

  const afterLogin = {
    url: page.url(),
    text: (await page.evaluate(() => document.body.innerText.slice(0, 300))),
  };

  // Go to the production page.
  await page.goto("http://localhost:3000/production");
  await page.waitForTimeout(10000);
  const production = {
    url: page.url(),
    text: (await page.evaluate(() => document.body.innerText.slice(0, 2500))),
  };
  return { afterLogin, production };
}
