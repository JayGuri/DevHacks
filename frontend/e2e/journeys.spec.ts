import { expect, test, type Page } from "@playwright/test";

const email = () => `e2e-${Date.now()}-${Math.floor(Math.random() * 1e6)}@example.com`;

async function signUp(page: Page, name: string, address = email()) {
  await page.goto("/signup");
  await page.getByLabel("Name").fill(name);
  await page.getByLabel("Email").fill(address);
  await page.getByLabel("Password").fill("a long password");
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByRole("heading", { name: "Projects", exact: true })).toBeVisible();
  return address;
}

async function createProject(page: Page, name: string, open = false) {
  await page.getByRole("button", { name: "New project" }).click();
  await page.getByLabel("Name").fill(name);
  if (open) await page.getByLabel(/Anyone can find it/).check();
  await page.getByRole("button", { name: "Create project" }).click();
  await expect(page.getByRole("heading", { name })).toBeVisible();
}

const DIGITS: Record<string, [number, number][]> = {
  1: [[0.5, 0.15], [0.5, 0.85]],
  7: [[0.25, 0.2], [0.75, 0.2], [0.45, 0.85]],
  0: [[0.5, 0.15], [0.3, 0.3], [0.28, 0.6], [0.5, 0.85], [0.7, 0.6], [0.7, 0.3], [0.5, 0.15]],
};

async function draw(page: Page, digit: string) {
  const pad = page.locator("canvas.pad");
  await pad.scrollIntoViewIfNeeded();
  const box = (await pad.boundingBox())!;
  const at = ([x, y]: [number, number]) => [box.x + x * box.width, box.y + y * box.height] as const;
  await page.mouse.move(...at(DIGITS[digit][0]));
  await page.mouse.down();
  for (const point of DIGITS[digit].slice(1)) await page.mouse.move(...at(point), { steps: 5 });
  await page.mouse.up();
}

test("a guest starts a run, trains in the browser, steers it and tries the model", async ({ page }) => {
  const problems: string[] = [];
  page.on("console", (m) => m.type() === "error" && problems.push(m.text()));
  page.on("pageerror", (e) => problems.push(e.message));

  await page.goto("/");
  await page.getByRole("button", { name: "Start a run now" }).first().click();
  await expect(page.getByText(/Round [2-9] of 40/)).toBeVisible({ timeout: 40_000 });

  for (const digit of Object.keys(DIGITS)) {
    await draw(page, digit);
    await page.locator(".keys").getByRole("button", { name: digit, exact: true }).click();
  }
  await page.getByRole("button", { name: "Train and send" }).click();
  await expect(page.getByText(/averaged into the shared model/)).toBeVisible();
  await expect(page.getByRole("button", { name: /^Guest, Person/ })).toBeVisible();

  await page.getByRole("button", { name: /^Device 6,/ }).click();
  await page.getByRole("button", { name: "Block device" }).click();
  await expect(page.getByRole("button", { name: "Unblock device" })).toBeVisible();
  await page.getByLabel("Averaging").selectOption("coordinate_median");
  await expect(page.getByRole("listitem").filter({ hasText: "Guest switched averaging to median" })).toBeVisible();

  await page.getByRole("button", { name: "Pause" }).click();
  await expect(page.locator(".status")).toHaveText("Paused");
  await page.getByRole("button", { name: "Resume" }).click();
  await expect(page.getByText(/Round (1[0-9]|2[0-9]) of 40/)).toBeVisible({ timeout: 40_000 });
  await page.getByRole("button", { name: "Stop" }).click();
  await expect(page.locator(".status")).toHaveText("Stopped");

  await expect(page.getByText(/running in your browser/)).toBeVisible();
  await draw(page, "7");
  await expect(page.getByText("This run: 7", { exact: true })).toBeVisible();
  expect(problems).toEqual([]);
});

test("two people: ask, approve, watch together, remove", async ({ page: lead, browser }) => {
  await signUp(lead, "Lead");
  const name = `Open lab ${Date.now()}`;
  await createProject(lead, name, true);

  const other = await (await browser.newContext()).newPage();
  await signUp(other, "Visitor");
  await other.getByRole("link", { name }).click();
  await other.getByLabel("Message to the lead").fill("I have some digits");
  await other.getByRole("button", { name: "Ask to join" }).click();
  await expect(other.getByText(/You asked to join/)).toBeVisible();

  await lead.reload();
  await lead.getByRole("button", { name: /Notifications, 1 unread/ }).click();
  await expect(lead.getByText(/Visitor/).first()).toBeVisible();
  await lead.keyboard.press("Escape");
  await lead.getByRole("button", { name: "Approve" }).click();
  await expect(lead.getByLabel("Role of Visitor")).toBeVisible();

  await lead.getByRole("button", { name: "New run", exact: true }).click();
  await lead.getByRole("radio", { name: /Learning Shakespeare/ }).check();
  await lead.getByRole("button", { name: "Start run" }).click();
  await expect(lead.getByRole("heading", { name: "Learning Shakespeare" })).toBeVisible();
  await expect(lead.getByText(/Round [3-9] of 40/)).toBeVisible({ timeout: 40_000 });

  await other.goto(lead.url());
  await expect(other.getByRole("button", { name: "Pause" })).toHaveCount(0);
  await other.getByRole("button", { name: "Train and send" }).click();
  await expect(other.getByText(/averaged into the shared model|Refused:/)).toBeVisible();

  await lead.getByRole("button", { name: "Stop" }).click();
  await lead.getByRole("button", { name: "Continue the line" }).click();
  await expect(lead.locator(".verse").first()).toContainText("My lord, the ");

  await lead.getByRole("link", { name }).click();
  await lead.getByRole("button", { name: "Remove", exact: true }).click();
  await lead.getByRole("button", { name: "Remove person" }).click();
  await expect(lead.getByLabel("Role of Visitor")).toHaveCount(0);
});

test("private project: strangers see nothing, the code lets them in", async ({ page: lead, browser }) => {
  await signUp(lead, "Lead");
  await createProject(lead, "Private lab");
  const code = await lead.locator(".code").innerText();

  const other = await (await browser.newContext()).newPage();
  await other.goto(lead.url());
  await expect(other.getByRole("heading", { name: "Project not found" })).toBeVisible();
  await signUp(other, "Friend");
  await other.getByLabel("Have an invite code?").fill("WRONGONE");
  await other.getByRole("button", { name: "Join project" }).click();
  await expect(other.locator(".hint.bad")).toBeVisible();
  await other.getByLabel("Have an invite code?").fill(code);
  await other.getByRole("button", { name: "Join project" }).click();
  await expect(other.getByRole("heading", { name: "Private lab" })).toBeVisible();
  await expect(other.locator(".code")).toHaveCount(0);

  await lead.getByRole("button", { name: "Settings" }).click();
  await lead.getByRole("button", { name: "Delete project" }).click();
  await lead.getByRole("dialog").getByRole("button", { name: "Delete project" }).click();
  await expect(lead.getByRole("heading", { name: "Projects", exact: true })).toBeVisible();
  await other.reload();
  await expect(other.getByRole("heading", { name: "Project not found" })).toBeVisible();
});

test("accounts: wrong password, sign out, sign back in, return to where you were", async ({ page }) => {
  const address = await signUp(page, "Sam");
  await page.getByRole("button", { name: "Account: Sam" }).click();
  await page.getByRole("button", { name: "Sign out" }).click();
  await page.goto("/signin?next=/learn");
  await page.getByLabel("Email").fill(address);
  await page.getByLabel("Password").fill("not my password");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("alert")).toHaveText("Email or password is incorrect.");
  await page.getByLabel("Password").fill("a long password");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/learn$/);
});

test("the live view recovers from a proxy error, and says so when access is lost", async ({ page: lead, browser }) => {
  await signUp(lead, "Lead");
  await createProject(lead, "Shaky lab");
  const code = await lead.locator(".code").innerText();
  await lead.getByRole("button", { name: "New run", exact: true }).click();
  await lead.getByRole("button", { name: "Start run" }).click();
  await expect(lead.getByText(/Round [1-9] of 40/)).toBeVisible({ timeout: 40_000 });

  const other = await (await browser.newContext()).newPage();
  await signUp(other, "Friend");
  await other.getByLabel("Have an invite code?").fill(code);
  await other.getByRole("button", { name: "Join project" }).click();
  await expect(other.getByRole("heading", { name: "Shaky lab" })).toBeVisible();
  let broken = 1;
  await other.route("**/stream?*", (route) => (broken-- > 0 ? route.fulfill({ status: 502, body: "bad gateway" }) : route.continue()));
  await other.goto(lead.url());
  await expect(other.getByText(/Connection lost/)).toBeVisible();
  await expect(other.getByText(/Connection lost/)).toHaveCount(0);

  await lead.getByRole("button", { name: "Pause" }).click();
  await lead.getByRole("link", { name: "Shaky lab" }).click();
  await lead.getByRole("button", { name: "Remove", exact: true }).click();
  await lead.getByRole("button", { name: "Remove person" }).click();
  await expect(other.getByRole("heading", { name: /no longer have access/ })).toBeVisible({ timeout: 30_000 });
});

test("the keyboard alone is enough to take part and read a verdict", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Start a run now" }).first().press("Enter");
  await expect(page.getByText(/Round [1-9] of 40/)).toBeVisible({ timeout: 40_000 });
  await page.getByRole("button", { name: "Take part" }).press("Enter");
  await page.getByRole("button", { name: "Add five sample digits" }).press("Enter");
  await page.getByRole("button", { name: "Train and send" }).press("Enter");
  await expect(page.getByText(/averaged into the shared model|Refused:/).first()).toBeVisible();
  await page.getByRole("button", { name: /^Device 6,/ }).press("Enter");
  await expect(page.locator(".verdicts .no").first()).toBeVisible();
  await page.getByRole("tab", { name: "Take part" }).press("ArrowRight");
  await page.getByRole("button", { name: "Use a sample digit" }).press("Enter");
  await expect(page.getByText(/^This run: (\d|no idea)$/)).toBeVisible();
  await page.getByRole("button", { name: "Stop" }).press("Enter");
  await expect(page.locator("h1")).toBeFocused();
});

for (const width of [320, 360, 768, 1440]) {
  test(`no page scrolls sideways at ${width}px, in either theme`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    for (const path of ["/", "/learn", "/projects", "/signin", "/signup", "/nowhere"]) {
      await page.goto(path);
      await expect(page.locator("h1")).toBeVisible();
      await page.getByRole("button", { name: /Use (dark|light) theme/ }).click();
      expect(await page.evaluate(() => document.documentElement.scrollWidth), path).toBeLessThanOrEqual(width);
    }
  });
}

test("a tapped update explains itself without pushing a phone page sideways", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 800 });
  await page.goto("/");
  await page.locator(".replay .job").nth(5).waitFor({ state: "attached" });
  await page.getByRole("button", { name: "Pause" }).click();
  const ends = page.locator(".replay .tracks .job > :last-child"); // the mark where each update arrived
  const count = await ends.count();
  for (const i of [0, Math.floor(count / 2), count - 1]) {
    await ends.nth(i).scrollIntoViewIfNeeded();
    const mark = (await ends.nth(i).boundingBox())!;
    await page.mouse.move(mark.x + mark.width / 2, mark.y + mark.height / 2);
    await expect(page.locator(".replay .tracks .tip")).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  }
});

test("the front page still works when the recording cannot load", async ({ page }) => {
  await page.route("**/demo.json", (route) => route.fulfill({ status: 503, body: "down" }));
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Start a run now" }).first()).toBeVisible();
  await expect(page.locator(".replay")).toHaveCount(0);
});

test("public pages show at once while the server sleeps, and a run starts when it wakes", async ({ page }) => {
  let wake = () => {};
  const awake = new Promise<void>((done) => { wake = done; });
  let refusals = 0; // while starting, the host also answers with its own error page
  await page.route("**/api/**", async (route) => {
    await awake;
    if (refusals++ < 4) await route.fulfill({ status: 502, contentType: "text/html", body: "<h1>502</h1>" });
    else await route.continue();
  });
  await page.goto("/learn");
  await expect(page.getByRole("heading", { name: "How it works" })).toBeVisible();
  await page.goto("/");
  await page.getByRole("button", { name: "Start a run now" }).first().click();
  await expect(page.getByText("The training server sleeps")).toBeVisible();
  wake();
  await page.waitForURL(/runs/);
  await page.getByRole("button", { name: "Stop" }).click();
});

test("search engines and link previews get real pages, and nothing private", async ({ request }) => {
  for (const [path, words] of [["/", "Train one model on many devices"], ["/learn", "Telling late from hostile"]]) {
    const html = await (await request.get(path)).text();
    expect(html).toContain(words);
    expect(html).toContain('property="og:title"');
    expect(html).not.toContain("noindex");
  }
  for (const path of ["/projects", "/signin", "/runs/x"]) expect(await (await request.get(path)).text()).toContain("noindex");
  expect(await (await request.get("/robots.txt")).text()).toContain("Disallow: /api/");
  expect((await request.get("/assets/old.js")).status()).toBe(404);
});
