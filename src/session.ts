import {
  chromium,
  type Browser,
  type BrowserContext,
  type ConsoleMessage,
  type Dialog,
  type Page,
  type Request,
  type Response,
  type Route,
} from "playwright";
import { isHostAllowed } from "./safety.js";

export type ConsoleEntry = {
  type: string;
  text: string;
  location: string;
};

export type NetworkEntry = {
  url: string;
  method: string;
  status: number | null;
  failure: string | null;
  resourceType: string;
};

const MAX_BUFFER = 100;
const DESKTOP = { width: 1440, height: 900 };
// tsx/esbuild injects __name inside page.evaluate callbacks. Define it in the page
// before those callbacks run. The expression is a string so the bundler does not rewrite it.
const NAME_HELPER = "globalThis.__name = (target) => target";

export class BrowserSession {
  private browser: Browser | null = null;
  private context: BrowserContext | null = null;
  private page: Page | null = null;
  private readonly attached = new WeakSet<Page>();
  private consoleEntries: ConsoleEntry[] = [];
  private networkEntries: NetworkEntry[] = [];
  private refIds = new Set<string>();
  private lastDocumentUrl = "";
  private closing = false;
  private blockedHosts: string[] = [];

  async getPage(): Promise<Page> {
    if (this.page && !this.page.isClosed()) return this.page;
    await this.openContext(DESKTOP);
    if (!this.page) throw new Error("Browser failed to start");
    await this.prepare(this.page);
    return this.page;
  }

  async replaceContext(): Promise<Page> {
    const viewport = this.page?.viewportSize() ?? DESKTOP;
    await this.openContext(viewport);
    if (!this.page) throw new Error("Browser failed to start");
    await this.prepare(this.page);
    return this.page;
  }

  async setViewport(width: number, height: number): Promise<void> {
    const page = await this.getPage();
    await page.setViewportSize({ width, height });
  }

  pages(): Page[] {
    return this.context?.pages() ?? [];
  }

  adopt(page: Page): void {
    if (this.page === page) return;
    this.page = page;
    this.attach(page);
    this.resetBuffers();
  }

  resetBuffers(): void {
    this.consoleEntries = [];
    this.networkEntries = [];
    this.refIds.clear();
  }

  /** Hosts whose main-frame navigation was aborted since the last call. */
  takeBlockedHosts(): string[] {
    const hosts = [...new Set(this.blockedHosts)];
    this.blockedHosts = [];
    return hosts;
  }

  getConsole(): ConsoleEntry[] {
    return [...this.consoleEntries];
  }

  getNetwork(): NetworkEntry[] {
    return [...this.networkEntries];
  }

  setRefs(ids: string[]): void {
    this.refIds = new Set(ids);
  }

  hasRef(ref: string): boolean {
    return this.refIds.has(ref);
  }

  async close(): Promise<void> {
    if (this.closing) return;
    this.closing = true;
    const context = this.context;
    const browser = this.browser;
    this.context = null;
    this.browser = null;
    this.page = null;
    this.resetBuffers();
    try {
      await context?.close().catch(() => undefined);
      await browser?.close().catch(() => undefined);
    } finally {
      this.closing = false;
    }
  }

  private async openContext(viewport: { width: number; height: number }): Promise<void> {
    if (!this.browser || !this.browser.isConnected()) {
      this.browser = await chromium.launch({ headless: process.env.HEADED !== "1" });
    }
    if (this.context) {
      await this.context.close().catch(() => undefined);
    }
    this.context = await this.browser.newContext({
      viewport,
      locale: "en-US",
    });
    await this.context.addInitScript({ content: NAME_HELPER });
    await this.context.route("**/*", (route) => this.guardNavigation(route));
    this.context.setDefaultTimeout(15_000);
    this.context.setDefaultNavigationTimeout(30_000);
    this.page = await this.context.newPage();
    this.lastDocumentUrl = "";
    this.resetBuffers();
    this.attach(this.page);
  }

  /**
   * Abort any main-frame navigation (typed URL, HTTP redirect hop, JS location change,
   * popup) to a host outside ALLOWED_HOSTS. Subresources and iframes are not restricted.
   */
  private async guardNavigation(route: Route): Promise<void> {
    const request = route.request();
    if (request.isNavigationRequest() && this.isMainFrameRequest(request)) {
      let blockedHost: string | null = null;
      try {
        const url = new URL(request.url());
        if ((url.protocol === "http:" || url.protocol === "https:") && !isHostAllowed(request.url())) {
          blockedHost = url.hostname.toLowerCase();
        }
      } catch {
        // Unparseable URLs are left to the browser.
      }
      if (blockedHost) {
        this.blockedHosts.push(blockedHost);
        this.pushNetwork({
          url: request.url().slice(0, 500),
          method: request.method(),
          status: null,
          failure: `blocked by ALLOWED_HOSTS: ${blockedHost}`,
          resourceType: request.resourceType(),
        });
        await route.abort("blockedbyclient").catch(() => undefined);
        return;
      }
    }
    if (request.isNavigationRequest() && this.isMainFrameRequest(request) && process.env.ALLOWED_HOSTS?.trim()) {
      await this.followOneHop(route);
      return;
    }
    await route.continue().catch(() => undefined);
  }

  // A popup's first request is issued before its frame exists; that is always a main frame.
  private isMainFrameRequest(request: Request): boolean {
    try {
      return request.frame().parentFrame() === null;
    } catch {
      return true;
    }
  }

  /**
   * Chromium follows HTTP redirects inside one intercepted request, so the guard never sees the
   * hops. For GET navigations, walk the redirect chain here without following it automatically
   * and block if any hop leaves ALLOWED_HOSTS. If the whole chain is allowed, let the browser
   * load it normally.
   */
  private async followOneHop(route: Route): Promise<void> {
    const request = route.request();
    if (request.method() !== "GET") {
      await route.continue().catch(() => undefined);
      return;
    }
    try {
      let current = request.url();
      for (let hop = 0; hop < 10; hop++) {
        const response = await route.fetch({ url: current, maxRedirects: 0 });
        const location = response.headers()["location"];
        if (response.status() < 300 || response.status() >= 400 || !location) break;
        current = new URL(location, current).toString();
        const url = new URL(current);
        if ((url.protocol === "http:" || url.protocol === "https:") && !isHostAllowed(current)) {
          const host = url.hostname.toLowerCase();
          this.blockedHosts.push(host);
          this.pushNetwork({
            url: current.slice(0, 500),
            method: "GET",
            status: null,
            failure: `blocked by ALLOWED_HOSTS: ${host}`,
            resourceType: request.resourceType(),
          });
          await route.abort("blockedbyclient").catch(() => undefined);
          return;
        }
      }
    } catch {
      // If the probe itself fails, fall through and let the browser report the real error.
    }
    await route.continue().catch(() => undefined);
  }

  private attach(page: Page): void {
    if (this.attached.has(page)) return;
    this.attached.add(page);

    page.on("console", (message: ConsoleMessage) => {
      const type = message.type();
      if (type !== "error" && type !== "warning") return;
      const location = message.location();
      const where = location.url ? `${location.url}:${location.lineNumber ?? 0}` : "";
      this.pushConsole({
        type,
        text: message.text().slice(0, 500),
        location: where,
      });
    });

    page.on("pageerror", (error: Error) => {
      this.pushConsole({
        type: "error",
        text: error.message.slice(0, 500),
        location: "pageerror",
      });
    });

    page.on("dialog", (dialog: Dialog) => {
      this.pushConsole({
        type: "warning",
        text: `Dismissed ${dialog.type()} dialog: ${dialog.message().slice(0, 300)}`,
        location: page.url(),
      });
      void dialog.dismiss().catch(() => undefined);
    });

    page.on("framenavigated", (frame) => {
      if (frame !== page.mainFrame()) return;
      const next = frame.url();
      if (this.sameDocument(this.lastDocumentUrl, next)) {
        this.lastDocumentUrl = next;
        return;
      }
      this.lastDocumentUrl = next;
      this.resetBuffers();
    });

    page.on("requestfailed", (request: Request) => {
      this.pushNetwork({
        url: request.url().slice(0, 500),
        method: request.method(),
        status: null,
        failure: request.failure()?.errorText ?? "request failed",
        resourceType: request.resourceType(),
      });
    });

    page.on("response", (response: Response) => {
      if (response.status() < 400) return;
      const request = response.request();
      this.pushNetwork({
        url: response.url().slice(0, 500),
        method: request.method(),
        status: response.status(),
        failure: null,
        resourceType: request.resourceType(),
      });
    });
  }

  private async prepare(page: Page): Promise<void> {
    const client = await page.context().newCDPSession(page);
    try {
      await client.send("Runtime.evaluate", { expression: NAME_HELPER });
    } finally {
      await client.detach();
    }
  }

  private sameDocument(previous: string, next: string): boolean {
    if (!previous || previous === next) return previous === next;
    try {
      const prevUrl = new URL(previous);
      const nextUrl = new URL(next);
      prevUrl.hash = "";
      nextUrl.hash = "";
      return prevUrl.toString() === nextUrl.toString();
    } catch {
      return false;
    }
  }

  private pushConsole(entry: ConsoleEntry): void {
    this.consoleEntries.push(entry);
    if (this.consoleEntries.length > MAX_BUFFER) this.consoleEntries.shift();
  }

  private pushNetwork(entry: NetworkEntry): void {
    this.networkEntries.push(entry);
    if (this.networkEntries.length > MAX_BUFFER) this.networkEntries.shift();
  }
}

export const session = new BrowserSession();
