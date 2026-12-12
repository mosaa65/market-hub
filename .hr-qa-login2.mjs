export default async function run(page, ui) {
  // تسجيل دخول المالك
  await page.locator('input[type="text"], input[type="tel"]').first().fill("mousa.mc13@gmail.com");
  await page.locator('input[type="password"]').fill("Mousa@2026!");
  await page.getByRole("button", { name: /دخول/ }).click();
  await page.waitForTimeout(5000);
  return { url: page.url() };
}
