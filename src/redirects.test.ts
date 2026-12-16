import assert from "node:assert/strict";
import { after, afterEach, before, describe, test } from "node:test";
import { startFixture } from "../scripts/fixture.js";
import { browserClick, browserClose, browserNavigate, browserNetwork, browserPageInfo, browserSnapshot } from "./tools.js";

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

  const requests = (path: string, host: string) =>
    fixture.requests.filter((line) => line.endsWith(` ${host}:${fixture.port} ${path}`)).length;
  const clickOn = async (name: string) => {
    const ref = (await browserSnapshot()).match(new RegExp(`"${name}" \\[ref=(\\w+)\\]`))?.[1];
    assert.ok(ref);
    return browserClick(ref);
  };

  afterEach(async () => {
    fixture.requests.length = 0;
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

  test("never sends a request to the disallowed host on a GET redirect", async () => {
    process.env.ALLOWED_HOSTS = "127.0.0.1";
    await assert.rejects(() => browserNavigate(`${allowed}/redirect?to=${encodeURIComponent(`${other}/next`)}`));
    assert.equal(requests("/next", "localhost"), 0);
  });

  test("blocks a form POST that redirects to a disallowed host before the request is sent", async () => {
    process.env.ALLOWED_HOSTS = "127.0.0.1";
    await browserNavigate(`${allowed}/post?to=${encodeURIComponent(`${other}/next`)}`);
    await assert.rejects(() => clickOn("Search"), /Navigation blocked.*"localhost"/);
    assert.equal(requests("/next", "localhost"), 0);
  });

  test("blocks a clicked link, stays on the page and lists it in browser_network", async () => {
    process.env.ALLOWED_HOSTS = "127.0.0.1";
    await browserNavigate(`${allowed}/link?to=${encodeURIComponent(`${other}/next`)}`);
    await assert.rejects(() => clickOn("Away"), /Navigation blocked.*"localhost"/);
    assert.match(await browserPageInfo(), /URL: http:\/\/127\.0\.0\.1:\d+\/link/);
    assert.match(await browserNetwork(), /blocked by ALLOWED_HOSTS: localhost/);
  });

  test("requests each allowed page once", async () => {
    process.env.ALLOWED_HOSTS = "127.0.0.1";
    await browserNavigate(`${allowed}/next`);
    assert.equal(requests("/next", "127.0.0.1"), 1);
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
