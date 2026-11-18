export default async function run(page) {
  // Pre-seed: skip welcome tour before app scripts run.
  await page.addInitScript(() => localStorage.setItem("vortex_welcome_seen", "true"));
  await page.goto("http://localhost:3000/auth");
  await page.waitForLoadState("domcontentloaded");
  await page.waitForTimeout(2000);

  // Email login (phone provider is disabled on this Supabase project).
  await page.getByRole("button", { name: "البريد الإلكتروني" }).click({ timeout: 10000 });
  await page.waitForSelector('input[type="email"]', { timeout: 10000 });
  await page.fill('input[type="email"]', "mousa.mc13@gmail.com");
  await page.fill("#login-email-password", "Super#2004");
  // Reset auth state deterministically, then retry once if the first submit fails.
  for (let i = 0; i < 2; i++) {
    await page.fill('input[type="email"]', "mousa.mc13@gmail.com");
    await page.fill("#login-email-password", "Super#2004");
    await page.locator('button[type="submit"]').last().click({ timeout: 10000 });
    await page.waitForTimeout(4000);
    const left = await page.evaluate(() => !location.pathname.includes("auth"));
    if (left) break;
  }
  const toastText = await page.evaluate(() =>
    document.body.innerText.match(/(غير صحيحة|خطأ|فشل|صحيح)[^\n]*/g)?.slice(0, 3),
  );

  // Wait until we leave the auth page (successful login redirects).
  await page
    .waitForFunction(() => !location.pathname.includes("auth"), null, { timeout: 20000 })
    .catch(() => {});
  await page.waitForTimeout(3000);

  const afterLogin = {
    url: page.url(),
    toastText,
    text: await page.evaluate(() => document.body.innerText.slice(0, 300)),
  };

  // Go to the production page.
  await page.goto("http://localhost:3000/production");
  await page.waitForTimeout(10000);
  const spinnerGone = await page.evaluate(() => !document.body.innerText.includes("جارٍ تحميل"));
  const text = await page.evaluate(() => document.body.innerText.slice(0, 2500));
  return { afterLogin, spinnerGone, text };
}
