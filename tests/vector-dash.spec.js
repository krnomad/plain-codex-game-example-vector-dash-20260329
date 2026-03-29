const { test, expect } = require("@playwright/test");

async function snapshot(page) {
  return page.evaluate(() => window.__vectorDash.snapshot());
}

test.beforeEach(async ({ page }) => {
  await page.goto("/");
});

test("starts from keyboard input and accepts movement", async ({ page }) => {
  await expect(page.getByRole("heading", { name: "Vector Dash" })).toBeVisible();
  await page.keyboard.press("Enter");

  await expect.poll(() => snapshot(page).then((state) => state.screen)).toBe("playing");

  const start = await snapshot(page);
  await page.keyboard.down("ArrowLeft");
  await page.evaluate(() => window.__vectorDash.step(18));
  await page.keyboard.up("ArrowLeft");
  const moved = await snapshot(page);

  expect(moved.playerX).toBeLessThan(start.playerX);
});

test("collecting a shard increases score and charge", async ({ page }) => {
  await page.keyboard.press("Enter");
  await page.evaluate(() => window.__vectorDash.setCharge(30));
  const before = await snapshot(page);

  await page.evaluate(() => {
    window.__vectorDash.injectShardAtPlayer();
    window.__vectorDash.step(24);
  });

  await expect.poll(() => snapshot(page).then((state) => state.shards)).toBeGreaterThan(before.shards);
  const after = await snapshot(page);
  expect(after.score).toBeGreaterThan(before.score);
  expect(after.charge).toBeGreaterThan(before.charge);
});

test("damage pressure can trigger the fail state", async ({ page }) => {
  await page.keyboard.press("Enter");
  await page.evaluate(() => {
    window.__vectorDash.forceDamage(2);
    window.__vectorDash.injectMineAtPlayer();
    window.__vectorDash.step(12);
  });

  await expect.poll(() => snapshot(page).then((state) => state.screen)).toBe("end");
  await expect(page.getByRole("heading", { name: "Run Lost" })).toBeVisible();
});

test("restart resets the run state", async ({ page }) => {
  await page.keyboard.press("Enter");
  await page.evaluate(() => {
    window.__vectorDash.forceDamage(2);
    window.__vectorDash.injectMineAtPlayer();
    window.__vectorDash.step(12);
  });

  await expect.poll(() => snapshot(page).then((state) => state.screen)).toBe("end");
  await page.getByRole("button", { name: "Dash Again" }).click();
  await expect.poll(() => snapshot(page).then((state) => state.screen)).toBe("playing");

  const restarted = await snapshot(page);
  expect(restarted.score).toBe(0);
  expect(restarted.charge).toBe(58);
  expect(restarted.integrity).toBe(3);
  expect(restarted.gates).toBe(0);
});
