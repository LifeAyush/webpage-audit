# Tools and settings

## Tools

| Tool | What it does |
| --- | --- |
| `browser_navigate` | Opens an `http` or `https` URL and waits for it to load. URLs with a username or password in them are rejected |
| `browser_go_back` | Goes to the previous page in this tab |
| `browser_wait` | Waits for exactly one of `text`, `ref` or `loadState` (`load` or `domcontentloaded`). `timeoutMs` is 5 seconds by default and at most 15 |
| `browser_snapshot` | Returns the page as an accessibility tree, with a ref such as `[ref=e1]` on elements the agent can use |
| `browser_click` | Clicks a ref, and follows a new tab if one opens. See [safety](safety.md) |
| `browser_fill` | Fills a field. Password and payment fields need `allowSensitive` |
| `browser_press` | Presses one key, with optional modifiers, on a ref. Same rules as click and fill, with no override |
| `browser_hover` | Hovers over a ref |
| `browser_scroll` | Scrolls 600 pixels up or down, after bringing a ref into view if one is given |
| `browser_set_viewport` | `desktop` (1440×900) or `mobile` (390×844). This changes the window size, not the browser's user agent |
| `browser_screenshot` | Saves a PNG under `reports/screenshots/` and returns it. Images over 4 MB are saved but not returned |
| `browser_console` | Console errors and warnings since the last page load |
| `browser_network` | Failed requests and 4xx or 5xx responses since the last page load |
| `browser_page_info` | Title, meta description, canonical link, headings, images with no `alt`, and links |
| `browser_performance` | Load timing from the browser's Navigation Timing and Resource Timing APIs. Not a Lighthouse score |
| `browser_accessibility` | Problems found by axe-core. "Incomplete" means axe could not finish the check, not that it failed |
| `browser_close` | Closes the browser |

Refs work only until the next snapshot. A very large page is returned with less depth, or cut at about 40,000 characters, and the reply says so.

Console and network lists keep the latest 100 entries for each tab. An empty list means nothing was recorded, not that the page has no problems.

Replies that contain page text wrap it in `<untrusted-page-content>`, so the agent can tell it apart from instructions.

## Prompt and resource

- **Prompt `audit_website`**: the audit checklist. Takes `url`, and optional `instructions` for this run.
- **Resource `webpage-audit://checklist`**: the same checklist, for clients that list resources.

## Settings

| Variable | Effect |
| --- | --- |
| `HEADED=1` | Shows the browser window |
| `ALLOWED_HOSTS` | Comma-separated hostnames the main page may open. Unset or blank means any. See [safety](safety.md#allowed_hosts) |

## Browser session

One Chromium stays open for the conversation. Moving to a different hostname starts a fresh context with no cookies. `www.example.com` and `example.com` count as different.

If Chromium is missing, run `npx playwright install chromium`.

## Try the tools by hand

MCP Inspector lets you call each tool from a web page:

```bash
npx @modelcontextprotocol/inspector npx tsx src/server.ts
```

## Checks

| Command | What it does |
| --- | --- |
| `npm run typecheck` | TypeScript check |
| `npm test` | Unit tests, and real-browser tests for safety, redirects and evidence |
| `npm run smoke` | Runs the tool functions against a local page |
| `npm run mcp-smoke` | Starts the server over stdio and calls all 17 tools |

GitHub Actions runs all four on Node 20 for every push and pull request.
