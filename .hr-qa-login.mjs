export default async function run(page, ui) {
  // تسجيل الدخول
  await page.goto("http://localhost:3000/login");
  await page.waitForTimeout(2000);
  const snap = await ui.snapshot();
  return { url: page.url(), snap: snap.slice(0, 800) };
}
