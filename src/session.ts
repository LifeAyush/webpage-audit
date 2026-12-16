import {
  chromium,
  type Browser,
  type BrowserContext,
  type CDPSession,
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

/** Evidence belongs to the tab that produced it, so an opener's errors never show up under its popup. */
type PageLog = {
  console: ConsoleEntry[];
  network: NetworkEntry[];
  /** Set while a new document is loading; holds the entries for the document request itself. */
  loading: NetworkEntry[] | null;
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
  private readonly logs = new WeakMap<Page, PageLog>();
  private readonly guarded = new WeakSet<Page>();
  private refIds = new Set<string>();
  private closing = false;
  private blockedHosts: string[] = [];
  private onBlock: () => void = () => undefined;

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
    this.refIds.clear();
  }

  resetBuffers(): void {
    if (this.page) this.reset(this.attach(this.page));
    this.refIds.clear();
  }

  /** Hosts whose main-frame navigation was aborted since the last call. */
  takeBlockedHosts(): string[] {
    const hosts = [...new Set(this.blockedHosts)];
    this.blockedHosts = [];
    return hosts;
  }

  /** Resolves at the next block. A page whose script redirect was aborted may never finish loading. */
  nextBlock(): Promise<null> {
    return new Promise((resolve) => {
      this.onBlock = () => resolve(null);
    });
  }

  private block(url: string): void {
    this.blockedHosts.push(new URL(url).hostname.toLowerCase());
    this.onBlock();
  }

  getConsole(): ConsoleEntry[] {
    return this.page ? [...this.attach(this.page).console] : [];
  }

  getNetwork(): NetworkEntry[] {
    return this.page ? [...this.attach(this.page).network] : [];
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
    this.refIds.clear();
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
    this.context.on("page", (page) => {
      this.attach(page);
      void this.guardRedirects(page).catch(() => undefined);
    });
    this.page = await this.context.newPage();
    await this.guardRedirects(this.page);
    this.refIds.clear();
  }

  /**
   * Abort any main-frame navigation (typed URL, link, JS location change, popup) to a host
   * outside ALLOWED_HOSTS. Subresources and iframes are not restricted.
   */
  private async guardNavigation(route: Route): Promise<void> {
    const request = route.request();
    if (request.isNavigationRequest() && this.isMainFrameRequest(request) && this.isOffHost(request.url())) {
      this.block(request.url());
      await route.abort("aborted").catch(() => undefined);
      return;
    }
    await route.continue().catch(() => undefined);
  }

  /**
   * Playwright routes only see the first request of a redirect chain. This separate CDP
   * interception sees every hop, for any method, before it is sent.
   */
  private async guardRedirects(page: Page): Promise<void> {
    if (!process.env.ALLOWED_HOSTS?.trim() || this.guarded.has(page)) return;
    this.guarded.add(page);
    const client: CDPSession = await page.context().newCDPSession(page);
    const { frameTree } = await client.send("Page.getFrameTree");
    client.on("Fetch.requestPaused", ({ requestId, request, frameId }) => {
      const blocked = frameId === frameTree.frame.id && this.isOffHost(request.url);
      if (blocked) this.block(request.url);
      const reply = blocked
        ? client.send("Fetch.failRequest", { requestId, errorReason: "Aborted" })
        : client.send("Fetch.continueRequest", { requestId });
      void reply.catch(() => undefined);
    });
    await client.send("Fetch.enable", { patterns: [{ resourceType: "Document" }] });
  }

  private isOffHost(url: string): boolean {
    return /^https?:/i.test(url) && !isHostAllowed(url);
  }

  // A popup's first request is issued before its frame exists; that is always a main frame.
  private isMainFrameRequest(request: Request): boolean {
    try {
      return request.frame().parentFrame() === null;
    } catch {
      return true;
    }
  }

  private attach(page: Page): PageLog {
    const known = this.logs.get(page);
    if (known) return known;
    const log: PageLog = { console: [], network: [], loading: null };
    this.logs.set(page, log);

    page.on("console", (message: ConsoleMessage) => {
      const type = message.type();
      if (type !== "error" && type !== "warning") return;
      const location = message.location();
      const where = location.url ? `${location.url}:${location.lineNumber ?? 0}` : "";
      push(log.console, { type, text: message.text().slice(0, 500), location: where });
    });

    page.on("pageerror", (error: Error) => {
      push(log.console, { type: "error", text: error.message.slice(0, 500), location: "pageerror" });
    });

    page.on("dialog", (dialog: Dialog) => {
      push(log.console, {
        type: "warning",
        text: `Dismissed ${dialog.type()} dialog: ${dialog.message().slice(0, 300)}`,
        location: page.url(),
      });
      void dialog.dismiss().catch(() => undefined);
    });

    const isDocument = (request: Request) => request.isNavigationRequest() && this.isMainFrameRequest(request);

    page.on("request", (request: Request) => {
      if (isDocument(request) && !request.redirectedFrom()) log.loading = [];
    });

    // Fires for hash and history changes too; only a document request means a new page.
    page.on("framenavigated", (frame) => {
      if (frame !== page.mainFrame()) return;
      if (process.env.ALLOWED_HOSTS?.trim() && this.isOffHost(frame.url())) {
        // Last resort, e.g. a popup that redirected before its guard was attached.
        this.block(frame.url());
        void page.goto("about:blank").catch(() => undefined);
      }
      if (!log.loading) return;
      const documentEntries = log.loading;
      this.reset(log);
      log.network = documentEntries;
      if (page === this.page) this.refIds.clear();
    });

    page.on("requestfailed", (request: Request) => {
      const entry = {
        url: request.url().slice(0, 500),
        method: request.method(),
        status: null,
        failure: this.isOffHost(request.url()) && isDocument(request)
          ? `blocked by ALLOWED_HOSTS: ${new URL(request.url()).hostname.toLowerCase()}`
          : (request.failure()?.errorText ?? "request failed"),
        resourceType: request.resourceType(),
      };
      push(log.network, entry);
      if (isDocument(request)) log.loading?.push(entry);
    });

    page.on("response", (response: Response) => {
      if (response.status() < 400) return;
      const request = response.request();
      const entry = {
        url: response.url().slice(0, 500),
        method: request.method(),
        status: response.status(),
        failure: null,
        resourceType: request.resourceType(),
      };
      push(isDocument(request) && log.loading ? log.loading : log.network, entry);
    });
    return log;
  }

  private reset(log: PageLog): void {
    log.console = [];
    log.network = [];
    log.loading = null;
  }

  private async prepare(page: Page): Promise<void> {
    const client = await page.context().newCDPSession(page);
    try {
      await client.send("Runtime.evaluate", { expression: NAME_HELPER });
    } finally {
      await client.detach();
    }
  }
}

function push<T>(entries: T[], entry: T): void {
  entries.push(entry);
  if (entries.length > MAX_BUFFER) entries.shift();
}

export const session = new BrowserSession();
