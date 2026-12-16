# webpage-audit

webpage-audit is an MCP server that gives an AI agent a real browser to audit a website with.

The agent can open pages, click, type and take screenshots. The server records console errors, failed requests, load timing and accessibility problems. It gives no scores and writes no report: the agent writes that from what was recorded.

I built it so that an audit rests on what the browser saw, not on what the agent guessed.

**Status: finished.** It does what I set out to build, and I don't plan to add features. It refuses payment and account buttons, and won't type into password fields unless told to. These are best-effort checks, not a guarantee, so use test sites and test accounts for anything that matters.

## Try it

You need Node.js 20 or later. `npm install` also downloads Chromium.

```bash
git clone https://github.com/LifeAyush/webpage-audit
cd webpage-audit
npm install
npm run demo
```

The demo starts a small local shop and plays the agent's part: it tries to pay, to submit the login form and to type a password, then opens a missing page. The port will differ:

```text
> open the shop
  HTTP status: 200

> click Pay
  Refusing to activate a payment or account button ("Pay"). An ordinary link with this name can still be opened for inspection. If you meant something else, use its own ref.

> press Enter in the Email field
  Refusing to activate a payment or account button ("Pay"). An ordinary link with this name can still be opened for inspection. If you meant something else, use its own ref.

> type a password
  Refusing to fill a password or payment field. Set allowSensitive only when the user explicitly asked to enter that value.

> open a page that does not exist
  HTTP status: 404

> ask what failed
  GET 404 document http://127.0.0.1:64189/missing

Payments the shop received: 0
```

## Use it with your agent

Add this to your MCP client's config, with the path to your clone:

```json
{
  "mcpServers": {
    "webpage-audit": {
      "command": "node",
      "args": ["/path/to/webpage-audit/bin/webpage-audit.mjs"]
    }
  }
}
```

In Cursor, you can open this folder instead and enable **webpage-audit** in the MCP settings. Then run the `audit_website` prompt with a URL, or ask:

```text
Use the audit_website prompt for https://developer.mozilla.org/.
Focus on the homepage and one documentation page.
```

The prompt asks the agent to write `reports/website-audit.md`. Two earlier results, made in October before v1.0.0: [MDN](reports/mdn-website-audit.md) and [Wikipedia](reports/wikipedia-website-audit.md).

[docs/tools.md](docs/tools.md) lists all 17 tools and the settings.

## How the agent stays safe

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/how-it-works-dark.svg">
  <img src="docs/images/how-it-works-light.svg" alt="The agent's click or key press passes a safety check before it reaches Chromium and the website. The agent gets back a refusal with the reason, or the recorded evidence">
</picture>

Before a click or key press, the server works out what it would really trigger:

- A button named as a payment or account action is refused, such as pay, sign in or delete account. There is no override.
- Submitting a form with a visible password or card field is refused, whatever the button is called.
- Typing into a password or payment field is refused unless the agent sets `allowSensitive`, which it is told to do only when you ask.
- With `ALLOWED_HOSTS` set, the main page can only go to the sites you list.

[docs/safety.md](docs/safety.md) has the exact rules and the tests for each.

## What I found building it

### The safety checks were easy to get around

I wrote 61 ways around my own rules and ran them against a local page that records every payment. In 50 of them, the action went through.

The check only read the name of the element the agent picked. Pressing Enter in a form's text field paid, because the field wasn't called "Pay". So did clicking the text inside the Pay button. A password could be typed one key at a time.

The check now looks at everything the click or key would reach: the elements around and inside it, labels, iframes, and the form that Enter would submit. All 61 are refused, and they run as tests. ([fix](https://github.com/LifeAyush/webpage-audit/commit/adebd92), [cases](src/bypass.test.ts))

### A 404 was reported as "no failures"

When a page itself returned 404, the server told the agent there were no failed requests. That is the worst mistake for a tool meant to stop agents making things up.

The log was cleared when the new page appeared, but the page's own response arrives just before that, so it was wiped. The server now keeps that response when it starts the new log. ([fix](https://github.com/LifeAyush/webpage-audit/commit/3800479), [tests](src/evidence.test.ts))

### The host limit missed redirects, and loaded every page twice

To see redirects, the server fetched each page itself, then let the browser load it again. It also skipped form submissions, so a form could still redirect to a blocked site.

It now checks each redirect inside the browser before it is sent, and each page is requested once. ([fix](https://github.com/LifeAyush/webpage-audit/commit/3800479), [tests](src/redirects.test.ts))

## Limitations

- **The checks read names, in English.** A payment button called "Continue", or one in another language, gets through unless its form shows a password or card field.
- **Links and direct URLs always open.** If a site does something when a link is opened, such as `/logout`, it will happen.
- **A page built to trick it can win.** It can run any script on an ordinary click, or change after the check.
- **Some harmless buttons are refused**, such as "Payment methods". I haven't measured how often this happens on real sites.
- **It stays logged out by design.** It can't get past logins, CAPTCHAs or rate limits for you.
- **Mobile means a narrow window**, not a phone's browser.

## Tests and code

```bash
npm test
npm run mcp-smoke
```

`npm test` runs the safety, redirect and evidence tests in a real browser against a local server. `npm run mcp-smoke` starts the server as an MCP client would and calls all 17 tools. To read the code, start with [`src/safety.ts`](src/safety.ts), then [`src/session.ts`](src/session.ts) and [`src/tools.ts`](src/tools.ts).

Bug reports are welcome; I'm not adding features. Questions about webpage-audit? [Book 30 minutes](https://cal.com/ayush-patil-s2zg3v/30min).

## License

[MIT](LICENSE)
