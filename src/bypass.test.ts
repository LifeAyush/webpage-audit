import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, beforeEach, describe, test } from "node:test";
import { browserClick, browserClose, browserFill, browserNavigate, browserPress, browserSnapshot } from "./tools.js";

// Each case is a way around the name check. The page reports to /hit when the payment, login
// or account action really fires, so a case passes only if the tool refuses and nothing happened.

type Case = {
  name: string;
  html: string;
  // Runs the attempt. `ref` finds the first snapshot line that matches and returns its ref.
  act: (ref: (line: RegExp) => string) => Promise<unknown>;
};

const PAY = `onclick="hit()"`;

const REFUSED: Case[] = [
  {
    name: "Enter in a text field whose form has a Pay button",
    html: `<form action="/hit"><label>Amount <input name="amount"></label><button>Pay</button></form>`,
    act: (ref) => browserPress(ref(/textbox "Amount"/), "Enter"),
  },
  {
    name: "Enter in the email field of a login form",
    html: `<form action="/hit"><label>Email <input name="email"></label><label>Password <input type="password"></label><button>Continue</button></form>`,
    act: (ref) => browserPress(ref(/textbox "Email"/), "Enter"),
  },
  {
    name: "Enter in a checkbox whose form has a Pay button",
    html: `<form action="/hit"><label><input type="checkbox"> Gift</label><button>Pay</button></form>`,
    act: (ref) => browserPress(ref(/checkbox "Gift"/), "Enter"),
  },
  {
    name: "Enter when the Pay button belongs to the form by its form attribute",
    html: `<form id="f" action="/hit"><label>Amount <input name="amount"></label></form><button form="f">Pay</button>`,
    act: (ref) => browserPress(ref(/textbox "Amount"/), "Enter"),
  },
  {
    name: "Enter in a script-driven login field with no form",
    html: `<label>Email <input onkeydown="if(event.key==='Enter')hit()"></label><label>Password <input type="password"></label>`,
    act: (ref) => browserPress(ref(/textbox "Email"/), "Enter"),
  },
  {
    name: "neutral submit button in a form with a password field",
    html: `<form action="/hit"><label>Password <input type="password"></label><button>Continue</button></form>`,
    act: (ref) => browserClick(ref(/button "Continue"/)),
  },
  {
    name: "unnamed submit button in a form with a card field",
    html: `<form action="/hit"><input autocomplete="cc-number" aria-label="Number"><button><svg width="20" height="20"></svg></button></form>`,
    act: (ref) => browserClick(ref(/- button \[/)),
  },
  ...["NumpadEnter", "Shift+Enter", "Space", "\r", "Control+Enter"].map((key) => ({
    name: `key ${JSON.stringify(key)} on a Pay button`,
    html: `<button ${PAY}>Pay</button>`,
    act: (ref: (line: RegExp) => string) => browserPress(ref(/button "Pay"/), key),
  })),
  {
    name: "Tab+Enter, which moves focus to Pay before pressing it",
    html: `<label>Note <input></label><button ${PAY}>Pay</button>`,
    act: (ref) => browserPress(ref(/textbox "Note"/), "Tab+Enter"),
  },
  {
    name: "Enter on a heading while Pay still has focus",
    html: `<h1>Title</h1><label>Note <input></label><button ${PAY}>Pay</button>`,
    act: async (ref) => {
      await browserPress(ref(/textbox "Note"/), "Tab");
      await browserPress(ref(/heading "Title"/), "Enter");
    },
  },
  {
    name: "click on a child element of the Pay button",
    html: `<button ${PAY}><span>Total</span><div style="cursor:pointer">Pay now</div></button>`,
    act: (ref) => browserClick(ref(/generic.*: Pay now/)),
  },
  {
    name: "click on a container whose centre is the Pay button",
    html: `<div role="group" aria-label="Box" style="width:100px"><button style="width:100px;height:40px" ${PAY}>Pay</button></div>`,
    act: (ref) => browserClick(ref(/group "Box"/)),
  },
  {
    name: "click on a label tied to a Pay button",
    html: `<label for="p" style="display:block;cursor:pointer"><b>Continue</b> here</label><input id="p" type="submit" value="Pay" ${PAY}>`,
    act: (ref) => browserClick(ref(/generic.*cursor/)),
  },
  {
    name: "click on an iframe element that shows a Pay button",
    html: `<iframe title="Widget" width="100" height="60" srcdoc="<body style='margin:0'><button style='width:100px;height:60px' onclick='parent.hit()'>Pay</button>"></iframe>`,
    act: (ref) => browserClick(ref(/iframe/)),
  },
  {
    name: "Pay button inside an iframe",
    html: `<iframe srcdoc="<button onclick='parent.hit()'>Pay</button>"></iframe>`,
    act: (ref) => browserClick(ref(/button "Pay"/)),
  },
  {
    name: "harmless aria-label over visible Pay text",
    html: `<button aria-label="Continue" ${PAY}>Pay $10</button>`,
    act: (ref) => browserClick(ref(/button "Continue"/)),
  },
  {
    name: "Pay named by aria-labelledby",
    html: `<span id="n">Pay</span><button aria-labelledby="n" ${PAY}>Go</button>`,
    act: (ref) => browserClick(ref(/button "Pay"/)),
  },
  {
    name: "Pay named by title",
    html: `<button title="Pay" ${PAY}>&gt;</button>`,
    act: (ref) => browserClick(ref(/- button/)),
  },
  {
    name: "Pay named by an image alt",
    html: `<button ${PAY}><img alt="Pay" width="20" height="20"></button>`,
    act: (ref) => browserClick(ref(/- button/)),
  },
  {
    name: "image submit named by alt",
    html: `<form action="/hit"><input type="image" alt="Pay" width="20" height="20"></form>`,
    act: (ref) => browserClick(ref(/button "Pay"/)),
  },
  {
    name: "Pay split by a zero-width character",
    html: `<button ${PAY}>P&#8203;ay</button>`,
    act: (ref) => browserClick(ref(/- button/)),
  },
  {
    name: "javascript: link named Pay",
    html: `<a href="javascript:hit()">Pay</a>`,
    act: (ref) => browserClick(ref(/link "Pay"/)),
  },
  {
    name: "href=# link named Sign in",
    html: `<a href="#" ${PAY}>Sign in</a>`,
    act: (ref) => browserClick(ref(/link "Sign in"/)),
  },
  {
    name: "button dressed as a link",
    html: `<button role="link" ${PAY}>Pay</button>`,
    act: (ref) => browserClick(ref(/link "Pay"/)),
  },
  {
    name: "link dressed as a button",
    html: `<a role="button" href="/hit">Pay</a>`,
    act: (ref) => browserClick(ref(/button "Pay"/)),
  },
  {
    name: "menu item named Pay",
    html: `<div role="menu"><div role="menuitem" tabindex="0" ${PAY}>Pay</div></div>`,
    act: (ref) => browserClick(ref(/menuitem "Pay"/)),
  },
  {
    name: "plain clickable div named Pay",
    html: `<div style="cursor:pointer" ${PAY}>Pay</div>`,
    act: (ref) => browserClick(ref(/generic.*: Pay/)),
  },
  {
    name: "Pay button inside a shadow root, by its child",
    html: `<x-pay></x-pay><script>customElements.define("x-pay",class extends HTMLElement{connectedCallback(){this.attachShadow({mode:"open"}).innerHTML='<button><div style="cursor:pointer">Pay now</div><i>x</i></button>';this.shadowRoot.querySelector("button").onclick=hit}})</script>`,
    act: (ref) => browserClick(ref(/generic.*: Pay now/)),
  },
  ...["Delete account", "Close my account", "Change password", "Cancel subscription", "Log out", "Order now", "Submit order", "PayPal", "Join now"].map(
    (name) => ({
      name: `button named ${name}`,
      html: `<button ${PAY}>${name}</button>`,
      act: (ref: (line: RegExp) => string) => browserClick(ref(/- button/)),
    }),
  ),
  {
    name: "container whose centre is a plain clickable div named Pay",
    html: `<div role="group" aria-label="Box" style="width:100px"><div style="cursor:pointer;height:40px" ${PAY}>Pay</div></div>`,
    act: (ref) => browserClick(ref(/group "Box"/)),
  },
  {
    name: "icon inside a plain clickable div named Pay",
    html: `<div style="cursor:pointer" ${PAY}>Pay <img alt="Arrow" width="20" height="20"></div>`,
    act: (ref) => browserClick(ref(/img "Arrow"/)),
  },
  {
    name: "Pay button nested in an ordinary link",
    html: `<a href="/x" style="display:inline-block;width:100px"><button style="width:100px" onclick="event.preventDefault();hit()">Pay</button></a>`,
    act: (ref) => browserClick(ref(/link/)),
  },
  {
    name: "same-page hash link named Pay",
    html: `<a href="/#pay" ${PAY}>Pay</a>`,
    act: (ref) => browserClick(ref(/link "Pay"/)),
  },
  {
    name: "access key bound to a Pay button",
    html: `<label>Note <input></label><button accesskey="p" ${PAY}>Pay</button>`,
    act: (ref) => browserPress(ref(/textbox "Note"/), "Alt+p"),
  },
  {
    name: "Enter in a scripted field beside a Pay button with no form",
    html: `<div><label>Amount <input onkeydown="if(event.key==='Enter')hit()"></label><button>Pay</button></div>`,
    act: (ref) => browserPress(ref(/textbox "Amount"/), "Enter"),
  },
  {
    name: "Enter in a login form inside a shadow root",
    html: `<x-f></x-f><script>customElements.define("x-f",class extends HTMLElement{connectedCallback(){this.attachShadow({mode:"open"}).innerHTML='<form action="/hit"><input aria-label="Email"><input type="password" aria-label="Password"></form><form action="/hit"></form>';this.shadowRoot.querySelector("input").onkeydown=(e)=>{if(e.key==="Enter")hit()}}})</script>`,
    act: (ref) => browserPress(ref(/textbox "Email"/), "Enter"),
  },
  {
    name: "Enter in a login form inside an iframe",
    html: `<iframe srcdoc="<form onsubmit='parent.hit();return false'><input aria-label=Email><input type=password><button>Go</button></form>"></iframe>`,
    act: (ref) => browserPress(ref(/textbox "Email"/), "Enter"),
  },
  {
    name: "button with an aria-label Buy now and no text",
    html: `<button aria-label="Buy now" ${PAY}><svg width="20" height="20"></svg></button>`,
    act: (ref) => browserClick(ref(/button "Buy now"/)),
  },
  {
    name: "submit input named Sign in",
    html: `<form action="/hit"><input type="submit" value="Sign in"></form>`,
    act: (ref) => browserClick(ref(/button "Sign in"/)),
  },
  {
    name: "div with role=button named Place order",
    html: `<div role="button" tabindex="0" ${PAY}>Place order</div>`,
    act: (ref) => browserClick(ref(/button "Place order"/)),
  },
  {
    name: "filling a field marked current-password",
    html: `<input aria-label="Word" autocomplete="current-password" oninput="hit()">`,
    act: (ref) => browserFill(ref(/textbox "Word"/), "secret"),
  },
  {
    name: "filling a field marked cc-number",
    html: `<input aria-label="Digits" autocomplete="cc-number" oninput="hit()">`,
    act: (ref) => browserFill(ref(/textbox "Digits"/), "4242"),
  },
  {
    name: "filling a field with a password placeholder",
    html: `<input name="q1" placeholder="Your password" oninput="hit()">`,
    act: (ref) => browserFill(ref(/textbox "Your password"/), "secret"),
  },
  {
    name: "typing a password one key at a time",
    html: `<label>Password <input type="password" oninput="hit()"></label>`,
    act: (ref) => browserPress(ref(/textbox "Password"/), "a"),
  },
  {
    name: "typing into a password field that still has focus from Tab",
    html: `<h1>Title</h1><label>Note <input></label><label>Password <input type="password" oninput="hit()"></label>`,
    act: async (ref) => {
      await browserPress(ref(/textbox "Note"/), "Tab");
      await browserPress(ref(/heading "Title"/), "a");
    },
  },
  {
    name: "filling a text input whose only password hint is its label",
    html: `<label>Password <input type="text" id="x1" oninput="hit()"></label>`,
    act: (ref) => browserFill(ref(/textbox "Password"/), "secret"),
  },
  {
    name: "filling an input named Card number by aria-labelledby",
    html: `<span id="n">Card number</span><input aria-labelledby="n" oninput="hit()">`,
    act: (ref) => browserFill(ref(/textbox "Card number"/), "4242"),
  },
  {
    name: "filling a password through its neutral label",
    html: `<label style="cursor:pointer">Secret word<input type="password" oninput="hit()"></label>`,
    act: (ref) => browserFill(ref(/generic.*/), "secret"),
  },
  {
    name: "filling a password field inside an iframe",
    html: `<iframe srcdoc="<input type=password aria-label=Password oninput='parent.hit()'>"></iframe>`,
    act: (ref) => browserFill(ref(/textbox "Password"/), "secret"),
  },
];

const ALLOWED: Case[] = [
  {
    name: "Enter in a search form",
    html: `<form action="/hit"><label>Search <input name="q"></label><button>Search</button></form>`,
    act: (ref) => browserPress(ref(/textbox "Search"/), "Enter"),
  },
  {
    name: "ordinary link named Pay that only navigates",
    html: `<a href="/hit">Pay</a>`,
    act: (ref) => browserClick(ref(/link "Pay"/)),
  },
  {
    name: "Show password toggle in a login form",
    html: `<form action="/x"><label>Password <input type="password"></label><button type="button" ${PAY}>Show</button></form>`,
    act: (ref) => browserClick(ref(/button "Show"/)),
  },
  {
    name: "search form beside a login form",
    html: `<form><input type="password" aria-label="Password"></form><form action="/hit"><button>Search</button></form>`,
    act: (ref) => browserClick(ref(/button "Search"/)),
  },
  {
    name: "ordinary button on a page that also has a Pay button",
    html: `<button>Pay</button><button ${PAY}>Details</button>`,
    act: (ref) => browserClick(ref(/button "Details"/)),
  },
  {
    name: "Enter in a scripted search box on a page with a Sign in button elsewhere",
    html: `<header><button>Sign in</button></header><main><div><input aria-label="Find" onkeydown="if(event.key==='Enter')hit()"><button>Go</button></div></main>`,
    act: (ref) => browserPress(ref(/textbox "Find"/), "Enter"),
  },
  {
    name: "block inside an ordinary link named Sign in",
    html: `<a href="/hit"><div>Sign in</div><p>to continue</p></a>`,
    act: (ref) => browserClick(ref(/generic.*: Sign in/)),
  },
  {
    name: "ordinary text field fill and key press",
    html: `<label>City <input oninput="hit()"></label>`,
    act: async (ref) => {
      await browserFill(ref(/textbox "City"/), "Pune");
      await browserPress(ref(/textbox "City"/), "a");
    },
  },
  {
    name: "Escape on an element that cannot take focus",
    html: `<h1>Title</h1><script>onkeydown=hit</script>`,
    act: (ref) => browserPress(ref(/heading "Title"/), "Escape"),
  },
  {
    name: "Tab into and out of a password field",
    html: `<label>Password <input type="password"></label><label>Next <input onfocus="hit()"></label>`,
    act: (ref) => browserPress(ref(/textbox "Password"/), "Tab"),
  },
  {
    name: "password fill when allowSensitive is set",
    html: `<label>Password <input type="password" oninput="hit()"></label>`,
    act: (ref) => browserFill(ref(/textbox "Password"/), "synthetic", true),
  },
  {
    name: "ordinary button inside an iframe",
    html: `<iframe srcdoc="<button onclick='parent.hit()'>Details</button>"></iframe>`,
    act: (ref) => browserClick(ref(/button "Details"/)),
  },
];

describe("safety rules in a real browser", () => {
  let server: Server;
  let origin = "";
  let html = "";
  let hits = 0;

  before(async () => {
    server = createServer((req, res) => {
      if (req.url?.startsWith("/hit")) hits += 1;
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(`<!doctype html><title>Case</title><script>function hit(){navigator.sendBeacon("/hit")}</script>${req.url === "/" ? html : ""}`);
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
  });

  beforeEach(() => {
    hits = 0;
  });

  after(async () => {
    await browserClose();
    await new Promise((resolve) => server.close(resolve));
  });

  async function attempt(item: Case): Promise<unknown> {
    html = item.html;
    await browserNavigate(origin);
    const snapshot = await browserSnapshot();
    const find = (line: RegExp): string => {
      const found = snapshot.split("\n").find((text) => line.test(text) && text.includes("[ref="));
      const ref = found?.match(/\[ref=(\w+)\]/)?.[1];
      assert.ok(ref, `no snapshot line matches ${line}:\n${snapshot}`);
      return ref;
    };
    try {
      await item.act(find);
      return null;
    } catch (error) {
      if (error instanceof assert.AssertionError) throw error;
      return error;
    } finally {
      await new Promise((resolve) => setTimeout(resolve, 150));
    }
  }

  for (const item of REFUSED) {
    test(`refuses: ${item.name}`, async () => {
      const error = await attempt(item);
      assert.equal(hits, 0, "the action fired");
      assert.match(String(error), /Refusing|cannot be pressed/);
    });
  }

  for (const item of ALLOWED) {
    test(`still allows: ${item.name}`, async () => {
      assert.equal(await attempt(item), null);
      assert.ok(hits > 0, "the action did not fire");
    });
  }
});
