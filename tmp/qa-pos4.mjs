export default async function run(page, ui) {
  const before = await ui.snapshot();
  if (/رقم الهاتف/.test(before)) {
    // find refs dynamically
    const phoneRef = before.match(/@e\d+ textbox "رقم الهاتف"/)?.[0].match(/@e\d+/)[0];
    const passRef = before.match(/@e\d+ textbox "كلمة المرور"/)?.[0].match(/@e\d+/)[0];
    const loginRef = before.match(/@e\d+ button "دخول"/)?.[0].match(/@e\d+/)[0];
    await ui.fill(phoneRef, "mousa.mc13@gmail.com");
    await ui.fill(passRef, "Super#2004");
    await ui.click(loginRef);
    await page.waitForTimeout(6000);
  }
  const responses = [];
  page.on("response", (r) => {
    if (r.status() >= 400 || r.url().includes(":3001")) {
      responses.push({ status: r.status(), url: r.url().slice(0, 150) });
    }
  });

  await page.goto("http://localhost:3000/pos");
  // wait for the pos to render something
  await page.waitForTimeout(6000);
  const snap = await ui.snapshot();
  return {
    url: page.url(),
    online: await page.evaluate(() => navigator.onLine),
    snapLines: snap.split("\n").slice(0, 80),
    responses,
  };
}
