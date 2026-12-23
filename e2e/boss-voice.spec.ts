import { expect, test, type Locator, type Page } from "@playwright/test";
import { expectNoSidewaysScroll, openSettings, tab, unlock } from "./support/boss";
import { runSimone } from "../scripts/ops/simone.mjs";

const SAID = "TEST call the printer Friday at 4:15";
const REPLY = "TEST reply: I noted the printer call for Friday at 4:15.";

/** A recognizer and a reader the test controls: `localStorage.voiceStandIn` is heard, refused, silent or none. */
async function standIn(page: Page) {
  await page.addInitScript(() => {
    const w = window as any;
    w.__spoken = [];
    w.__listens = [];
    class Recognition {
      static available = async () => "available";
      local = false;
      get processLocally() { return this.local; }
      set processLocally(value: boolean) { this.local = value; }
      onresult: any; onerror: any; onend: any;
      start() {
        w.__listens.push({ local: this.local });
        const mode = localStorage.getItem("voiceStandIn");
        setTimeout(() => {
          if (mode === "heard") {
            this.onresult?.({ resultIndex: 0, results: [Object.assign([{ transcript: "call the printer Friday" }], { isFinal: true })] });
            this.onend?.();
          }
          if (mode === "refused") this.onerror?.({ error: "not-allowed" });
        }, 150);
      }
      abort() {}
    }
    const value = localStorage.getItem("voiceStandIn") === "none" ? undefined : Recognition;
    Object.defineProperty(window, "SpeechRecognition", { configurable: true, value });
    Object.defineProperty(window, "webkitSpeechRecognition", { configurable: true, value });
    Object.defineProperty(window, "SpeechSynthesisUtterance", { configurable: true, value: class { constructor(public text: string) {} } });
    Object.defineProperty(window, "speechSynthesis", { configurable: true, value: {
      getVoices: () => [{ localService: true, lang: "en-US", name: "stand-in" }],
      speak: (u: { text: string }) => w.__spoken.push(u.text),
      cancel: () => {},
    } });
  });
}

const SHOTS = [
  { width: 320, scheme: "light" as const }, { width: 320, scheme: "dark" as const },
  { width: 390, scheme: "light" as const }, { width: 390, scheme: "dark" as const },
];

async function shoot(page: Page, part: Locator, name: string, path: (file: string) => string) {
  for (const { width, scheme } of SHOTS) {
    await page.setViewportSize({ width, height: 844 });
    await page.emulateMedia({ colorScheme: scheme });
    await expectNoSidewaysScroll(page);
    await part.screenshot({ path: path(`${name}-${width}-${scheme}.png`) });
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ colorScheme: "light" });
}

test("the Siri key, a TEST ask by voice, Speak and Read aloud", async ({ page, request }, info) => {
  test.setTimeout(150_000);
  await page.setViewportSize({ width: 390, height: 844 });
  const errors: string[] = [];
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  page.on("pageerror", (e) => errors.push(String(e)));
  await standIn(page);
  await unlock(page);
  await page.evaluate(() => localStorage.setItem("voiceStandIn", "heard"));

  // Settings: make the key (shown once), the shortcut file is served whole, the setup steps are there.
  await openSettings(page);
  const block = page.getByTestId("voice-key");
  await block.getByRole("button", { name: "Make Siri key" }).click();
  const key = (await block.getByTestId("voice-key-value").textContent())!;
  expect(key).toMatch(/^bsv_[a-f0-9]{64}$/);
  await expect(block.getByText(/The Siri key is on/)).toBeVisible();
  await expect(block.getByRole("link", { name: "Add shortcut" })).toHaveAttribute("href", "/Boss%20Simone.shortcut");
  const file = await request.get("/Boss%20Simone.shortcut");
  expect(file.status()).toBe(200);
  expect((await file.body()).subarray(0, 4).toString()).toBe("AEA1");
  await shoot(page, block, "settings-key", (f) => info.outputPath(f));

  // The phone: the key and no session. A marked TEST ask.
  const phone = await request.post("/api/boss/simone/voice", { headers: { Authorization: `Bearer ${key}` }, data: { text: SAID } });
  expect(phone.status()).toBe(201);
  expect((await phone.json()).say).toContain(`Saved. I heard: ${SAID}.`);

  // Simone answers it, through the same claim and finish her Mac uses.
  const { data: { token } } = await (await page.request.post("/api/boss/open-loops/intake-token")).json();
  const ran = await runSimone({
    api: async (method, route, body) => {
      const receipt = await page.request.fetch(`/api/boss/simone${route}`, { method, data: body, headers: { Authorization: `Bearer ${token}` } });
      expect(receipt.ok()).toBe(true);
      return (await receipt.json()).data;
    },
    run: async () => ({ successful: true, log: [
      { type: "assistant", message: { content: [{ type: "tool_use", id: "look", name: "WebSearch" }] } },
      { type: "user", message: { content: [{ type: "tool_result", tool_use_id: "look", content: "TEST" }] } },
      { type: "result", subtype: "success", result: `${REPLY}\nOUTPUT: 1 done` },
    ].map((entry) => JSON.stringify(entry)).join("\n") }),
  });
  expect(ran).toMatchObject({ state: "done" });

  // Key value is gone on a reload: it is shown once.
  await page.reload();
  await openSettings(page);
  await expect(page.getByTestId("voice-key").getByText(/The Siri key is on/)).toBeVisible();
  await expect(page.getByTestId("voice-key-value")).toHaveCount(0);
  await page.reload();

  // Tell Simone: what was said by voice, its state and the whole answer; Read aloud is a tap.
  // A note Simone takes from spoken words comes only from a run, so the walk adds one to the real answer.
  await page.route("**/api/boss/simone/voice/asks", async (r) => {
    const res = await r.fetch();
    const json = await res.json();
    (json.data ?? json).noted = [{
      id: "note_1", kind: "reminder", created_at: Date.now(), remind_at: Date.now() + 3 * 86_400_000,
      subject: "By voice, unconfirmed: TEST call the printer about the four hundred postcards for the spring table",
      summary: "(Said by voice, not yet confirmed.) TEST ask them to hold the order until the new logo is in.",
    }];
    await r.fulfill({ response: res, json });
  });
  // The note is added to the list only, so the tap's answer is stood in for too: one failure, then saved.
  // The real confirm and close routes are proven in tests/boss/simoneVoice.test.ts.
  let taps = 0;
  await page.route("**/api/boss/simone/voice/asks/note_1/confirm", async (r) => {
    taps += 1;
    if (taps === 1) return r.abort();
    await r.fulfill({ json: { ok: true, data: { ok: true, state: "confirmed", changed: true } } });
  });
  await page.getByTestId("tell-simone-fab").click();
  const box = page.getByTestId("tell-sheet").getByTestId("tell-simone");
  const asks = box.getByTestId("voice-asks");
  const noted = asks.getByTestId("voice-noted");
  await expect(noted).toContainText("Noted by voice, not confirmed");
  await expect(noted).toContainText("Confirm keeps one as a real note she follows up on");
  await expect(noted).toContainText("TEST call the printer about the four hundred postcards");
  await expect(noted).not.toContainText("unconfirmed:");
  await expect(noted.getByRole("button", { name: "Confirm" })).toBeVisible();
  await expect(noted.getByRole("button", { name: "Close" })).toBeVisible();
  await shoot(page, noted, "tell-simone-noted", (f) => info.outputPath(f));
  await noted.getByRole("button", { name: "Confirm" }).click();
  await expect(noted.getByRole("alert")).toContainText("Could not save that");
  // The tap cut off above is the one console error this journey expects; anything else still fails it.
  await expect.poll(() => errors).toEqual(["Failed to load resource: net::ERR_FAILED"]);
  errors.length = 0;
  await shoot(page, noted, "tell-simone-noted-failed", (f) => info.outputPath(f));
  await noted.getByRole("button", { name: "Confirm" }).click();
  await expect(box.getByRole("status").filter({ hasText: "Confirmed. Simone follows up on it" })).toBeVisible();
  await expect(asks).toContainText(SAID);
  await expect(asks).toContainText("Answered");
  await expect(asks).toContainText(REPLY);
  await expect(asks).not.toContainText("tsk_");
  await asks.getByRole("button", { name: "Read aloud" }).click();
  await expect(asks.getByRole("button", { name: "Stop reading" })).toBeVisible();
  expect(await page.evaluate(() => (window as any).__spoken)).toEqual([REPLY]);

  // Heard: the words land in the box for her to check; nothing is sent until she taps Send.
  const text = box.getByLabel("What should Simone do?");
  const note = box.getByTestId("voice-note");
  let sent = 0;
  page.on("request", (r) => { if (r.method() === "POST" && /intake\/simone|simone\/message/.test(r.url())) sent += 1; });
  await box.getByRole("button", { name: "Speak" }).click();
  await expect(text).toHaveValue("call the printer Friday");
  await expect(note).toContainText("Check what I heard");
  expect(await page.evaluate(() => (window as any).__listens)).toEqual([{ local: true }]);
  expect(sent).toBe(0);
  await shoot(page, box, "tell-simone-heard", (f) => info.outputPath(f));

  await page.evaluate(() => localStorage.setItem("voiceStandIn", "refused"));
  await box.getByRole("button", { name: "Speak" }).click();
  await expect(note).toContainText("The microphone is not allowed");

  await page.evaluate(() => localStorage.setItem("voiceStandIn", "silent"));
  await box.getByRole("button", { name: "Speak" }).click();
  await expect(box.getByText("Listening…")).toBeVisible();
  await expect(box.getByRole("button", { name: "Send to Simone" })).toBeDisabled();
  await shoot(page, box, "tell-simone-listening", (f) => info.outputPath(f));
  await expect(note).toContainText("I did not hear anything", { timeout: 15_000 });
  await expect(text).toHaveValue("call the printer Friday");

  // A browser with no speech support: no Speak button, the keyboard's microphone instead.
  await page.evaluate(() => localStorage.setItem("voiceStandIn", "none"));
  await page.reload();
  await page.getByTestId("tell-simone-fab").click();
  await expect(box.getByText("To talk instead of type, use the microphone on your keyboard.")).toBeVisible();
  await expect(box.getByRole("button", { name: "Speak" })).toHaveCount(0);
  await shoot(page, box, "tell-simone-no-speech", (f) => info.outputPath(f));
  await page.getByTestId("tell-sheet").getByTestId("sheet-close").click();

  // Simone's own page shows the same list.
  await tab(page, "Team");
  await page.getByTestId("team-card").filter({ hasText: "Simone" }).click();
  await expect(page.getByTestId("employee-message-simone").getByTestId("voice-asks")).toContainText(SAID);

  // One tap turns it off, and the old key opens nothing.
  await openSettings(page);
  await page.getByTestId("voice-key").getByRole("button", { name: "Turn off Siri key" }).click();
  await expect(page.getByTestId("voice-key").getByText("No Siri key yet.")).toBeVisible();
  const after = await request.post("/api/boss/simone/voice", { headers: { Authorization: `Bearer ${key}` }, data: { text: "TEST after off" } });
  expect(after.status()).toBe(401);
  expect((await after.json()).say).toContain("Not saved.");
  expect(errors, "console errors on the voice journey").toEqual([]);

  // A read that fails is "could not check", never "no key" and never an empty list of what she said.
  await page.route("**/api/boss/simone/voice/**", (r) => r.fulfill({ status: 500, contentType: "application/json", body: '{"ok":false}' }));
  await page.reload();
  await openSettings(page);
  await expect(page.getByTestId("voice-key").getByText("Could not check the Siri key")).toBeVisible();
  await expect(page.getByTestId("voice-key").getByText("No Siri key yet.")).toHaveCount(0);
  await page.reload();
  await page.getByTestId("tell-simone-fab").click();
  await expect(box.getByText("Could not read what you said by voice")).toBeVisible();
});
