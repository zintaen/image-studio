// Run from tests/ci_smoke.py with a disposable checkout and synthetic fixture.
const { chromium } = require("playwright");
const assert = require("node:assert/strict");

(async () => {
  assert.equal(process.env.CI, "true");
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({
      viewport: { width: 1280, height: 900 },
    });
    // Skip the first-run onboarding sheet so it cannot block clicks.
    await page.addInitScript(() =>
      localStorage.setItem("studio.onboarded.v1", "1"),
    );
    const errors = [];
    page.on("pageerror", (err) => errors.push(err.message));
    page.on("response", (r) => {
      if (r.status() >= 400) errors.push(r.status() + " " + r.url());
    });
    page.setDefaultTimeout(10000);
    await page.goto("http://127.0.0.1:8189/");
    await page.waitForSelector("#blocker");
    assert(
      await page.isDisabled("#submit"),
      "Empty model catalog must block sampling",
    );
    await page.setInputFiles("#upload", process.argv[2]);
    await page.click("#toggleRegion");
    await page.click('[data-region="paint"]');
    const mask = page.locator("#editMask");
    await mask.scrollIntoViewIfNeeded();
    const bounds = await mask.boundingBox();
    await page.mouse.move(bounds.x + 12, bounds.y + 12);
    await page.mouse.down();
    await page.mouse.move(bounds.x + 65, bounds.y + 60, { steps: 4 });
    await page.mouse.up();
    assert(
      await page.evaluate(
        () =>
          new FormData(document.querySelector("#composer")).get("editorMask")
            .size > 100,
      ),
    );
    await page.click("#undoStroke");
    assert(await page.isDisabled("#undoStroke"));
    await page.click('[data-region="extend"]');
    assert.equal(
      await page.evaluate(() =>
        new FormData(document.querySelector("#composer")).get("editorScale"),
      ),
      "0.75",
    );
    await page.click("#quickRef");
    await page.getByRole("button", { name: "Phóng 2×", exact: true }).click();
    await page.waitForFunction(
      () => document.querySelector("#result").naturalWidth === 240,
    );
    await page.click("nav [data-view=library]");
    await page.waitForSelector("#gallery .libraryCard");
    assert.equal(await page.locator("#gallery .libraryCard").count(), 1);
    await page.click("#lib-filter");
    await page.waitForSelector("#lib-filters");
    for (const width of [1280, 375]) {
      await page.setViewportSize({ width, height: 830 });
      for (const tab of ["queue", "create", "models", "library"]) {
        await page.click("nav [data-view=" + tab + "]");
        await page.waitForSelector("#" + tab);
        assert(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth + 1,
          ),
          "overflow " + tab + " on " + width,
        );
      }
    }
    assert.deepEqual(errors, []);
    console.log(
      "Studio smoke passed: model guard, brush, outpaint, local resize, library, desktop and mobile navigation",
    );
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
