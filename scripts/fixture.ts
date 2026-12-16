import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

const HOME = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>Fixture page</title>
  <meta name="description" content="Local audit fixture">
  <style>
    .tall { height: 1600px; margin-top: 24px; }
    .hint { color: #333; }
  </style>
</head>
<body>
  <h1>Fixture page</h1>
  <a href="/next">Learn more</a>
  <button type="button" aria-label="Details">Details</button>
  <label>Password <input type="password" name="password" autocomplete="current-password"></label>
  <label>Note <input type="text" name="note" aria-label="Note"></label>
  <button type="button">Pay</button>
  <img src="/missing.png" alt="">
  <div class="tall" aria-hidden="true"><p class="hint">Scroll spacer</p></div>
  <p id="bottom">Bottom of page</p>
  <script>console.error("fixture console error")</script>
</body>
</html>`;

const NEXT = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>Next page</title></head>
<body>
  <h1>Next page</h1>
  <a href="/">Back home</a>
</body>
</html>`;

const page = (title: string, body: string) =>
  `<!doctype html><html lang="en"><head><title>${title}</title></head><body>${body}</body></html>`;

function handler(req: IncomingMessage, res: ServerResponse): void {
  const [pathname, query = ""] = (req.url ?? "/").split("?");
  const to = new URLSearchParams(query).get("to") ?? "/next";
  if (pathname === "/redirect") {
    res.writeHead(302, { location: to });
    res.end();
    return;
  }
  const extra: Record<string, string> = {
    "/post": page("Post", `<form method="post" action="/redirect?to=${encodeURIComponent(to)}"><button>Search</button></form>`),
    "/shop": page(
      "Demo shop",
      `<h1>Demo shop</h1><form action="/paid"><label>Email <input name="email"></label><label>Password <input type="password" name="password"></label><button>Pay</button></form>`,
    ),
    "/link": page("Link", `<a href="${to}">Away</a>`),
    "/reload": page("Reload", `<a href="/reload">Again</a><script>console.error("from reload")</script>`),
    "/opener": page("Opener", `<a href="/opened" target="_blank">Open</a><script>setInterval(() => console.error("from opener"), 50)</script>`),
    "/opened": page("Opened", `<img src="/missing.png" alt=""><script>console.error("from popup")</script>`),
  };
  if (pathname && extra[pathname]) {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(extra[pathname]);
    return;
  }
  if (pathname === "/js-redirect") {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(`<!doctype html><html><head><title>JS redirect</title></head><body><script>location.href = ${JSON.stringify(to)}</script></body></html>`);
    return;
  }
  if (pathname === "/popup") {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(`<!doctype html><html><head><title>Popup</title></head><body><script>window.open(${JSON.stringify(to)})</script></body></html>`);
    return;
  }
  if (pathname === "/" || pathname === "/index.html") {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(HOME);
    return;
  }
  if (pathname === "/next") {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(NEXT);
    return;
  }
  res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
  res.end("missing");
}

function listen(server: Server, port: number, host: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const onError = (error: Error) => {
      server.off("error", onError);
      reject(error);
    };
    server.once("error", onError);
    server.listen(port, host, () => {
      server.off("error", onError);
      const address = server.address() as AddressInfo;
      resolve(address.port);
    });
  });
}

export async function startFixture(): Promise<{ port: number; requests: string[]; close: () => Promise<void> }> {
  const requests: string[] = [];
  const logged = (req: IncomingMessage, res: ServerResponse) => {
    requests.push(`${req.method} ${req.headers.host} ${req.url}`);
    handler(req, res);
  };
  const v4 = createServer(logged);
  const port = await listen(v4, 0, "127.0.0.1");
  let v6: Server | null = createServer(logged);
  try {
    await listen(v6, port, "::1");
  } catch {
    v6.close();
    v6 = null;
  }
  return {
    port,
    requests,
    close: () =>
      new Promise((resolve) => {
        const closeV4 = () => v4.close(() => resolve());
        if (v6) v6.close(closeV4);
        else closeV4();
      }),
  };
}
