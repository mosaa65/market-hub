export default async function run(page) {
  await page.goto("http://localhost:3000/auth");
  await page.waitForLoadState("domcontentloaded");
  await page.waitForTimeout(3000);
  const buttons = await page.evaluate(() =>
    Array.from(document.querySelectorAll("button")).map((b) => b.textContent.trim()).filter(Boolean).slice(0, 30),
  );
  const inputs = await page.evaluate(() =>
    Array.from(document.querySelectorAll("input")).map((i) => i.type + "|" + i.id + "|" + i.placeholder),
  );
  return { buttons, inputs, url: page.url() };
}
