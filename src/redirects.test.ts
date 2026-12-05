import assert from "node:assert/strict";
import { after, afterEach, before, describe, test } from "node:test";
import { startFixture } from "../scripts/fixture.js";
import { browserClose, browserNavigate } from "./tools.js";

// 127.0.0.1 and localhost reach the same fixture server but are different hostnames.
describe("ALLOWED_HOSTS across redirects", () => {
  let fixture: Awaited<ReturnType<typeof startFixture>>;
  let allowed: string;
  let other: string;

  before(async () => {
    fixture = await startFixture();
    allowed = `http://127.0.0.1:${fixture.port}`;
    other = `http://localhost:${fixture.port}`;
  });

  afterEach(async () => {
    delete process.env.ALLOWED_HOSTS;
    await browserClose();
  });

  after(async () => {
    await fixture.close();
  });

  test("blocks an allowed -> disallowed HTTP redirect", async () => {
    process.env.ALLOWED_HOSTS = "127.0.0.1";
    await assert.rejects(
      () => browserNavigate(`${allowed}/redirect?to=${encodeURIComponent(`${other}/next`)}`),
      /Navigation blocked.*"localhost"/,
    );
  });

  test("blocks a JS location redirect to a disallowed host", async () => {
    process.env.ALLOWED_HOSTS = "127.0.0.1";
    await assert.rejects(
      () => browserNavigate(`${allowed}/js-redirect?to=${encodeURIComponent(`${other}/next`)}`),
      /Navigation blocked.*"localhost"/,
    );
  });

  test("blocks a popup to a disallowed host", async () => {
    process.env.ALLOWED_HOSTS = "127.0.0.1";
    await assert.rejects(
      () => browserNavigate(`${allowed}/popup?to=${encodeURIComponent(`${other}/next`)}`),
      /Navigation blocked.*"localhost"/,
    );
  });

  test("follows allowed -> allowed redirects", async () => {
    process.env.ALLOWED_HOSTS = "127.0.0.1";
    const out = await browserNavigate(`${allowed}/redirect?to=${encodeURIComponent(`${allowed}/next`)}`);
    assert.match(out, /Final URL: http:\/\/127\.0\.0\.1:\d+\/next/);
  });

  test("follows a JS redirect between allowed hosts", async () => {
    process.env.ALLOWED_HOSTS = "127.0.0.1,localhost";
    const out = await browserNavigate(`${allowed}/js-redirect?to=${encodeURIComponent(`${other}/next`)}`);
    assert.match(out, /Final URL: http:\/\/localhost:\d+\/next/);
  });

  test("applies no restriction when ALLOWED_HOSTS is unset", async () => {
    const out = await browserNavigate(`${allowed}/redirect?to=${encodeURIComponent(`${other}/next`)}`);
    assert.match(out, /Final URL: http:\/\/localhost:\d+\/next/);
  });
});
