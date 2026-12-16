import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { startFixture } from "../scripts/fixture.js";
import {
  browserClick,
  browserClose,
  browserConsole,
  browserNavigate,
  browserNetwork,
  browserSnapshot,
} from "./tools.js";

describe("console and network evidence", () => {
  let fixture: Awaited<ReturnType<typeof startFixture>>;
  let origin: string;

  before(async () => {
    fixture = await startFixture();
    origin = `http://127.0.0.1:${fixture.port}`;
  });

  after(async () => {
    await browserClose();
    await fixture.close();
  });

  const clickOn = async (name: string) => {
    const ref = (await browserSnapshot()).match(new RegExp(`"${name}" \\[ref=(\\w+)\\]`))?.[1];
    assert.ok(ref);
    return browserClick(ref);
  };

  test("lists the page itself when it returns an error status", async () => {
    await browserNavigate(`${origin}/nowhere`);
    assert.match(await browserNetwork(), /GET 404 document .*\/nowhere/);
  });

  test("starts again when the same URL is loaded from a link", async () => {
    await browserNavigate(`${origin}/reload`);
    await clickOn("Again");
    assert.match(await browserConsole(), /since navigation: 1\n/);
  });

  test("follows a new tab and keeps its evidence apart from the opener's", async () => {
    await browserNavigate(`${origin}/opener`);
    assert.match(await clickOn("Open"), /A new tab opened.*\/opened/s);
    const messages = await browserConsole();
    assert.match(messages, /from popup/);
    assert.doesNotMatch(messages, /from opener/);
    assert.match(await browserNetwork(), /missing\.png/);
  });
});
