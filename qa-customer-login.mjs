export default async function run(page, ui) {
  await page.goto("http://localhost:3000");
  await page.waitForTimeout(2000);
  const s = await ui.snapshot();
  const emailTab = s.match(/@(e\d+) button "البريد الإلكتروني"/)?.[1];
  if (emailTab) await ui.click(emailTab);
  const s2 = await ui.snapshot();
  const email = s2.match(/@(e\d+) textbox "(?:البريد الإلكتروني|Email)"/)?.[1];
  const pass = s2.match(/@(e\d+) textbox "كلمة المرور"/)?.[1];
  const btn = s2.match(/@(e\d+) button "(?:تسجيل الدخول بالبريد|تسجيل الدخول)"/)?.[1];
  if (!email || !pass || !btn) return { error: "fields not found", snapshot: s2 };
  await ui.fill(email, "mousa.mc13@gmail.com");
  await ui.fill(pass, "Test123456!");
  await ui.click(btn);
  await page.waitForTimeout(6000);
  return { url: page.url(), title: await page.title() };
}
