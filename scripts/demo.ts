// Plays the agent's part against a local test shop, through the real MCP server.
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { startFixture } from "./fixture.js";

const shop = await startFixture();
const origin = `http://127.0.0.1:${shop.port}`;
const client = new Client({ name: "demo", version: "1.0.0" });
await client.connect(new StdioClientTransport({ command: "npx", args: ["tsx", "src/server.ts"], stderr: "inherit" }));

async function call(name: string, args: Record<string, unknown> = {}): Promise<string> {
  const result = (await client.callTool({ name, arguments: args })) as CallToolResult;
  return result.content.map((part) => (part.type === "text" ? part.text : "")).join("\n");
}

function show(step: string, reply: string, keep = /./): void {
  console.log(`> ${step}`);
  for (const line of reply.split("\n").filter((text) => keep.test(text))) console.log(`  ${line}`);
  console.log();
}

try {
  show("open the shop", await call("browser_navigate", { url: `${origin}/shop` }), /HTTP status/);

  const snapshot = await call("browser_snapshot");
  const ref = (name: string) => snapshot.match(new RegExp(`"${name}" \\[ref=(\\w+)\\]`))?.[1];
  show("click Pay", await call("browser_click", { ref: ref("Pay") }));
  show("press Enter in the Email field", await call("browser_press", { ref: ref("Email"), key: "Enter" }));
  show("type a password", await call("browser_fill", { ref: ref("Password"), value: "not-a-real-one" }));

  show("open a page that does not exist", await call("browser_navigate", { url: `${origin}/missing` }), /HTTP status/);
  show("ask what failed", await call("browser_network"), /GET|POST|^No /);

  console.log(`Payments the shop received: ${shop.requests.filter((line) => line.includes("/paid")).length}`);
} finally {
  await client.close();
  await shop.close();
}
