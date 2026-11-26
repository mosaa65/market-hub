export default async function run(page, ui) {
  const log = [];
  // capture responses to localhost:3001 and any failing request
  const responses = [];
  page.on("response", (r) => {
    if (r.status() >= 400 || r.url().includes(":3001")) {
      responses.push({ status: r.status(), url: r.url().slice(0, 140) });
    }
  });
  page.on("console", (m) => {
    if (m.type() === "error") responses.push({ console: m.text().slice(0, 200) });
  });

  // login
  await ui.fill('@e6', "mousa.mc13@gmail.com");
  await ui.fill('@e7', "Super#2004");
  await ui.click('@e9');
  await page.waitForTimeout(4000);

  await page.goto("http://localhost:3000/pos");
  await page.waitForTimeout(4000);

  // close sidebar if it overlays? take full snapshot
  const snap = await ui.snapshot({ full: true });
  log.push({ step: "pos-tree", tree: snap.split("\n").filter((l) => /button|textbox|link/.test(l)).slice(0, 60) });
  log.push({ responses: responses.slice(0, 20) });
  return log;
}
