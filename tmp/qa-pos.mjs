export default async function run(page, ui) {
  const log = [];

  // login
  const before = await ui.snapshot();
  const phone = before.match(/@(e\d+) (textbox|spinbutton)[^\n]*يellitelephone|@(e\d+) textbox/);
  log.push({ step: "login-page", snapshot: before.split("\n").slice(0, 12) });

  // fill phone + password
  const fields = before.split("\n").filter((l) => /textbox|button "دخول/.test(l));
  log.push({ fields });

  const userField = fields.find((l) => /الهاتف|phone|email/i.test(l))?.match(/@e\d+/)?.[0];
  const passField = fields.find((l) => /كلمة المرور|password/i.test(l))?.match(/@e\d+/)?.[0];
  const loginBtn = fields.find((l) => /button "دخول/.test(l))?.match(/@e\d+/)?.[0];
  if (!userField || !passField || !loginBtn) return { error: "login fields not found", log };

  await ui.fill(userField, "mousa.mc13@gmail.com");
  await ui.fill(passField, "Super#2004");
  await ui.click(loginBtn);
  await page.waitForTimeout(4000);
  log.push({ step: "after-login", url: page.url() });

  // go to POS
  await page.goto("http://localhost:3000/pos");
  await page.waitForTimeout(4000);
  const snap = await ui.snapshot();
  log.push({ step: "pos", url: page.url(), online: await page.evaluate(() => navigator.onLine), snapshot: snap.split("\n").slice(0, 25) });

  return log;
}
