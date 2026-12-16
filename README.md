# webpage-audit

[![CI](https://github.com/LifeAyush/webpage-audit/actions/workflows/ci.yml/badge.svg)](https://github.com/LifeAyush/webpage-audit/actions/workflows/ci.yml)

Local [MCP](https://modelcontextprotocol.io) server that lets an agent open a real browser, interact with a site, and collect evidence. **The server does not write the audit** — the agent follows the `audit_website` prompt and writes `reports/website-audit.md`.

![MDN homepage desktop sample](reports/samples/mdn-home-desktop.png)

https://github.com/LifeAyush/webpage-audit

## Why this instead of a generic browser MCP

- **Audit checklist** — `audit_website` prompt (also exposed as MCP resource `webpage-audit://checklist`)
- **Safety defaults** — refuses payment and account buttons, and refuses typing into password or payment fields unless `allowSensitive` is set. Best effort, see [known limits](#how-the-agent-stays-safe)
- **Evidence discipline** — console, network, Navigation Timing, axe; no invented Lighthouse scores
- **Agent-authored reports** — sample MDN and Wikipedia audits are tracked in-repo

MIT licensed. The package is private and is not published to npm.

## Quick start

Requires Node.js 20+.

```bash
git clone https://github.com/LifeAyush/webpage-audit.git
cd webpage-audit
npm install
npm start
```

`postinstall` downloads Chromium. If needed later: `npx playwright install chromium`.

Or run the bin entry after install: `npx webpage-audit` (same as `npm start`).

**MCP Inspector** (no Cursor required):

```bash
npx @modelcontextprotocol/inspector npx tsx src/server.ts
```

Optional environment variables:

| Variable | Effect |
| --- | --- |
| `HEADED=1` | Show the browser window |
| `ALLOWED_HOSTS` | Comma-separated hostnames. Top-level navigation to any other host is blocked (see below). Unset or blank means no restriction |

One Chromium stays open for the conversation. `browser_navigate` reuses the context on the same hostname and starts a fresh one when the host changes (`www` and apex count as different hosts).

### What `ALLOWED_HOSTS` enforces

When set, the browser context aborts every **main-frame navigation** to a host that is not listed (exact hostname match, so `www.example.com` and `example.com` are different hosts). This covers:

- the URL passed to `browser_navigate`
- HTTP 3xx redirects, checked at every hop before the request is sent, including after a form POST
- script redirects such as `location.href = ...`
- popups and new tabs opened by the page

`browser_navigate` and `browser_click` then return an error naming the blocked host, and the tab stays where it was. A blocked link or script redirect also shows up in `browser_network`. If a new tab redirects before the check is attached to it, the request may be sent; the tab is then sent to `about:blank`.

Not enforced: subresources (images, scripts, XHR/fetch) and iframes, which may load from other hosts. Ports and schemes are not part of the match.

## How the agent stays safe

**The threat.** The agent drives a real Chromium with real network access. A page can show it a "Buy now" button, a login form, or a link to somewhere else, and page text can try to talk the agent into acting on it. The server does not rely on the agent resisting; it enforces some limits itself. They reduce accidents. They are not a guarantee against a page built to defeat them.

| Control | What it does | Tests |
| --- | --- | --- |
| Blocked actions | `browser_click`, and `browser_press` with Enter or Space, refuse a control named as a payment or account action (pay, buy, checkout, sign in, register, log out, delete account, change password and similar). They check what would really be activated: visible text as well as the accessible name, parents and children of the ref, labels, iframes, and the form that Enter would submit. There is no override | [`src/bypass.test.ts`](src/bypass.test.ts), names in [`src/safety.test.ts`](src/safety.test.ts) |
| Sensitive forms | Submitting a form that has a visible password or card field is refused, whatever its button is called | [`src/bypass.test.ts`](src/bypass.test.ts) |
| Sensitive typing | `browser_fill` refuses password, card, `cc-*` and bank-number fields unless `allowSensitive` is set; `browser_press` refuses to type into them at all | [`src/bypass.test.ts`](src/bypass.test.ts), names in [`src/safety.test.ts`](src/safety.test.ts) |
| Host allow-list | With `ALLOWED_HOSTS` set, main-frame navigation to any other host is aborted, including HTTP redirects, script redirects and popups | [`src/redirects.test.ts`](src/redirects.test.ts), `assertAllowedHost` in [`src/safety.test.ts`](src/safety.test.ts) |
| Evidence only | Page text is wrapped in `<untrusted-page-content>`, and the `audit_website` prompt tells the agent not to follow instructions found there or to invent console, network, performance or axe results | not unit-tested; `mcp-smoke` only checks that the prompt loads with its arguments |

`bypass.test.ts` and `redirects.test.ts` run in a real browser against a local server that records whether the action fired, so a test fails if the tool only looks like it refused.

**Known limits.**

- The checks read names and field hints, in English. A payment button called "Continue", or one in another language, is not caught unless its form has a visible password or card field.
- Links that load a normal page can always be opened, and `browser_navigate` opens any `http`/`https` URL. If a site performs an action on a plain GET (for example `/logout`), opening that URL performs it.
- A page can run any script on an ordinary click, change after the check, or hide controls in a closed shadow root. The server cannot see that.
- Some harmless controls are refused too, such as a button called "Payment methods".
- `ALLOWED_HOSTS` covers main-frame navigation only. Subresources and iframes can load from other hosts. Ports and schemes are not part of the match.
- Sensitive-field detection relies on type, label, name, placeholder and autocomplete hints; a field with none of these is not caught.
- `allowSensitive` is a flag the agent sets, so it is only as safe as the instruction to set it only when the user asked.
- Safety checks run inside the server process, not in a separate sandbox. Use test accounts and test sites for anything that matters.

## Use it from Cursor

This repo registers the server as **webpage-audit** in [`.cursor/mcp.json`](.cursor/mcp.json):

```json
{
  "mcpServers": {
    "webpage-audit": {
      "command": "npx",
      "args": ["tsx", "src/server.ts"]
    }
  }
}
```

1. Open this folder in Cursor.
2. In Settings → MCP, enable **webpage-audit**.
3. Ask the agent to audit a URL, or run the `audit_website` prompt.

[`.cursor/rules/website-audit.mdc`](.cursor/rules/website-audit.mdc) tells the agent to fetch that prompt (`url` required, `instructions` optional).

```text
Use the audit_website prompt for https://developer.mozilla.org/.
In instructions, focus on the homepage search and one documentation page.
Do not submit forms that cause real-world side effects.
```

## Sample audits

Logged-out reviews (homepage at both viewports plus one linked page):

- [MDN Web Docs](reports/mdn-website-audit.md)
- [English Wikipedia](reports/wikipedia-website-audit.md)

Screenshots: [reports/samples](reports/samples).

## Tools

`browser_snapshot` returns a nested accessibility tree. Interactive nodes are marked `[ref=e1]`. Refs work only until the next snapshot. Very large trees are retaken at a smaller depth or truncated (~40,000 characters).

`browser_wait` takes exactly one of `text`, `ref`, or `loadState` (`load` or `domcontentloaded`). `timeoutMs` defaults to 5s and is capped at 15s.

| Tool | What it does |
| --- | --- |
| `browser_navigate` | Open an `http`/`https` URL; result says `Context: fresh` or `Context: reused` |
| `browser_go_back` | Previous page in this tab |
| `browser_wait` | Wait for text, ref, or load state |
| `browser_snapshot` | Accessibility tree with refs |
| `browser_click` | Click a ref; follows a new tab if one opens (payment/account actions rejected) |
| `browser_fill` | Fill a ref (password/payment need `allowSensitive`) |
| `browser_press` | One key on a ref (same rules as click and fill; no override) |
| `browser_hover` | Hover a ref |
| `browser_scroll` | Scroll; optional ref into view |
| `browser_set_viewport` | `desktop` (1440×900) or `mobile` (390×844) |
| `browser_screenshot` | PNG under `reports/screenshots/` |
| `browser_console` | Errors/warnings since last navigation |
| `browser_network` | Failed requests and 4xx/5xx |
| `browser_page_info` | Title, meta, headings, missing alt, links |
| `browser_performance` | Navigation Timing (not Lighthouse) |
| `browser_accessibility` | axe-core violations |
| `browser_close` | Close the browser |

Page text is wrapped in `<untrusted-page-content>`.

**Resource:** `webpage-audit://checklist` — same workflow text agents can discover without only relying on prompts.

## Limits

- Only `http` and `https`; embedded credentials rejected.
- Safety rules and what they miss: [how the agent stays safe](#how-the-agent-stays-safe).
- No CAPTCHA / auth / rate-limit bypass.
- Empty console or network means none captured; axe Incomplete is not a confirmed failure.

## Checks

```bash
npm run typecheck
npm test
npm run smoke
npm run mcp-smoke
```

- `test` — unit tests, plus real-browser tests for safety bypasses, redirects, and console/network evidence (`node:test`)
- `smoke` — fixture browser path including hover, press, scroll, and safety rejects
- `mcp-smoke` — stdio client; lists tools, reads the checklist resource, loads `audit_website`, and **invokes all 17 tools** on the fixture

GitHub Actions runs those on Node 20 for pushes and pull requests.

---

Building something similar, or stuck on MCP servers or browser agents? Happy to dig in with you: [grab 30 min](https://cal.com/ayush-patil-s2zg3v/30min).
