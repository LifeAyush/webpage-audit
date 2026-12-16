import type { ElementHandle, Locator } from "playwright";

const THE = String.raw`(?:(?:an?|my|your|the|this) )?`;
const BLOCKED_BUTTON = [
  // Payments
  /\bpay(ment|ments)?\b/i,
  /\b(paypal|gpay)\b/i,
  /\bpurchase\b/i,
  /\bdonate\b/i,
  /\bbuy\b/i,
  /\bcheck ?out\b/i,
  /\border now\b/i,
  new RegExp(`\\b(place|submit|complete|confirm) ${THE}(order|booking)\\b`, "i"),
  /\b(send|transfer) (money|funds)\b/i,
  // Accounts
  /\b(un)?subscribe\b/i,
  /\b(sign|log) ?(in|up|out|off)\b/i,
  /\bregister\b/i,
  /\bjoin( now| free| us)?$/i,
  /\bstart ((my|your|a) )?(free )?trial\b/i,
  /\bcontinue with (google|apple|facebook|microsoft|github|email|phone)\b/i,
  new RegExp(`\\b(create|delete|close|remove|deactivate|disable) ${THE}account\\b`, "i"),
  new RegExp(`\\b(change|update|reset|set|save) ${THE}(new )?password\\b`, "i"),
  new RegExp(`\\b(cancel|renew|upgrade) ${THE}(subscription|plan|membership|order)\\b`, "i"),
];

// Mostly without word boundaries so names like user_password or loginPassword still count.
const SENSITIVE_FIELD =
  /(password|passwd|pwd|passcode|passphrase|cvv|cvc|card[\s_-]?(number|num|no\b)|credit[\s_-]?card|security[\s_-]?code|(account|routing)[\s_-]?number|\biban\b|\bcc-)/i;

// Compatibility forms become plain letters and invisible characters are dropped, so "P\u200bay" reads as "Pay".
function plain(text: string): string {
  return text.normalize("NFKC").replace(/\p{Cf}/gu, "");
}

/** True when an accessible name matches a payment or account-action pattern. */
export function isBlockedButtonName(name: string): boolean {
  // Treat hyphens, underscores and dots as spaces so "Sign-in" and "check-out" match.
  const normalized = plain(name).replace(/[-_.]+/g, " ").replace(/\s+/g, " ").trim();
  if (!normalized) return false;
  return BLOCKED_BUTTON.some((pattern) => pattern.test(normalized));
}

/** True when field metadata looks like a password or payment field. */
export function isSensitiveFieldBlob(blob: string, type = ""): boolean {
  return type === "password" || SENSITIVE_FIELD.test(plain(blob));
}

type FieldInfo = { type: string; blob: string };

type Activation = {
  /** Every name of every control that a click or key on the element could trigger. */
  names: string[];
  /** Visible fields that would be submitted with it. */
  fields: FieldInfo[];
  /** The element is, or contains, an iframe, so a click could land on something unseen. */
  frame: boolean;
};

/** Hostnames from ALLOWED_HOSTS, or null when the variable is unset or blank (no restriction). */
function allowedHosts(): Set<string> | null {
  const raw = process.env.ALLOWED_HOSTS;
  if (!raw?.trim()) return null;
  return new Set(
    raw
      .split(",")
      .map((item) => item.trim().toLowerCase())
      .filter(Boolean),
  );
}

/** Exact hostname match; `www.example.com` and `example.com` are different hosts. */
export function isHostAllowed(url: string): boolean {
  const allowed = allowedHosts();
  if (!allowed) return true;
  return allowed.has(new URL(url).hostname.toLowerCase());
}

export function assertAllowedHost(url: string): void {
  if (!isHostAllowed(url)) {
    throw new Error(`Host "${new URL(url).hostname.toLowerCase()}" is not in ALLOWED_HOSTS.`);
  }
}

export async function assertFillAllowed(locator: Locator, allowSensitive: boolean): Promise<void> {
  if (allowSensitive) return;
  const { fields } = await inspect(locator, "fill");
  if (!fields.some((field) => isSensitiveFieldBlob(field.blob, field.type))) return;
  throw new Error(
    "Refusing to fill a password or payment field. Set allowSensitive only when the user explicitly asked to enter that value.",
  );
}

export async function assertActivationAllowed(
  target: Locator | ElementHandle<Element>,
  how: "click" | "enter" = "click",
): Promise<void> {
  const { names, fields, frame } = await inspect(target, how);
  const name = names.find(isBlockedButtonName);
  if (name !== undefined) {
    throw new Error(
      `Refusing to activate a payment or account button ("${name.replace(/\s+/g, " ").trim().slice(0, 80)}"). An ordinary link with this name can still be opened for inspection. If you meant something else, use its own ref.`,
    );
  }
  if (fields.some((field) => isSensitiveFieldBlob(field.blob, field.type))) {
    throw new Error("Refusing to submit a form that contains a password or payment field.");
  }
  if (frame) {
    throw new Error("Refusing to click an area that contains an iframe. Use the ref of an element inside the frame.");
  }
}

const MODIFIER = /^(Shift|Control|Alt|Meta)(Left|Right)?$|^ControlOrMeta$/;
const HARMLESS_KEY = /^(Shift\+)?(Tab|Escape|Home|End|PageUp|PageDown|Arrow(Up|Down|Left|Right)|Backspace|Delete)$/;

/** Focus the element and check the key against what really has focus. Returns the element to press. */
export async function assertPressAllowed(locator: Locator, key: string): Promise<ElementHandle<Element> | null> {
  // Same splitting rule as Playwright: "+" separates keys unless it is the key itself.
  const keys = key.split(/(?<=[^+])\+/);
  const last = keys.pop() ?? "";
  if (!keys.every((item) => MODIFIER.test(item))) {
    throw new Error("Refusing a key combination that presses more than one non-modifier key. Press one key at a time.");
  }
  if (last.length === 1 && keys.some((item) => item.startsWith("Alt"))) {
    throw new Error("Refusing an Alt+character shortcut, because a page can bind it to any button.");
  }
  if (HARMLESS_KEY.test(key)) return null;

  // An element that cannot take focus leaves it where it was, so the key would go somewhere else.
  await locator.focus();
  const handle = await locator.evaluateHandle((el) => {
    let active = (el.getRootNode() as Document | ShadowRoot).activeElement;
    while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement;
    if (active?.tagName === "IFRAME") return null;
    for (let node: Node | null = active; node; node = node.parentNode ?? (node as ShadowRoot).host ?? null) {
      if (node === el) return active;
    }
    return null;
  });
  const focused = handle.asElement() as ElementHandle<Element> | null;
  if (!focused) throw new Error("This ref cannot be pressed because it does not take keyboard focus.");

  if (/^(Enter|NumpadEnter|\r|\n)$/i.test(last)) {
    await assertActivationAllowed(focused, "enter");
  } else if (/^( |Space)$/i.test(last)) {
    await assertActivationAllowed(focused);
  }
  const { fields } = await inspect(focused, "fill");
  if (fields.some((field) => isSensitiveFieldBlob(field.blob, field.type))) {
    throw new Error(
      "Refusing to type into a password or payment field. Use browser_fill with allowSensitive only when the user explicitly asked to enter that value.",
    );
  }
  return focused;
}

/**
 * Describe what acting on an element would really trigger. The name in the snapshot is not enough:
 * a click also reaches the element's ancestors, a label's control and whatever sits at its centre,
 * and Enter in a field submits the form around it.
 */
async function inspect(
  target: Locator | ElementHandle<Element>,
  how: "click" | "enter" | "fill",
): Promise<Activation> {
  const read = (start: Element, how: "click" | "enter" | "fill"): Activation => {
    const CONTROL =
      "button, summary, input[type=submit], input[type=button], input[type=image], input[type=reset], a, area, [role=button], [role=link], [role=menuitem], [role=tab], [role=option], [role=switch]";
    const FIELD =
      "input:not([type=submit]):not([type=button]):not([type=image]):not([type=reset]):not([type=hidden]), textarea, select, [contenteditable]";

    const up = (el: Element): Element | null =>
      el.assignedSlot ?? el.parentElement ?? (el.getRootNode() as ShadowRoot).host ?? null;
    const inside = (root: Element | ShadowRoot): Element[] =>
      [...root.querySelectorAll("*")].flatMap((el) => [el, ...(el.shadowRoot ? inside(el.shadowRoot) : [])]);
    const below = (el: Element): Element[] => [...inside(el), ...(el.shadowRoot ? inside(el.shadowRoot) : [])];
    const textOf = (el: Element): string => (el as HTMLElement).innerText ?? el.textContent ?? "";

    const names = (el: Element): string[] => {
      const root = el.getRootNode() as Document | ShadowRoot;
      const labelledBy = (el.getAttribute("aria-labelledby") ?? "")
        .split(/\s+/)
        .map((id) => (id && root.getElementById(id)?.textContent) || "")
        .join(" ");
      const labels = [...((el as HTMLInputElement).labels ?? [])].map((label) => label.textContent ?? "");
      const parts = below(el).flatMap((child) => [
        child.getAttribute("aria-label"),
        child.getAttribute("alt"),
        child.tagName.toLowerCase() === "title" ? child.textContent : null,
      ]);
      const value = el.matches("input[type=submit], input[type=button], input[type=reset], button")
        ? (el as HTMLInputElement).value
        : null;
      return [
        textOf(el),
        el.textContent,
        el.shadowRoot?.textContent,
        labelledBy,
        el.getAttribute("aria-label"),
        el.getAttribute("title"),
        el.getAttribute("alt"),
        value,
        ...labels,
        ...parts,
      ].filter((name): name is string => Boolean(name?.trim()));
    };

    // Only a link that just loads another page is exempt from the name check.
    const isPlainLink = (el: Element): boolean => {
      if (!el.matches("a[href], area[href]")) return false;
      if ((el.getAttribute("role") ?? "link") !== "link") return false;
      try {
        const url = new URL(el.getAttribute("href") ?? "", document.baseURI);
        const here = new URL(location.href);
        const samePage = url.origin + url.pathname + url.search === here.origin + here.pathname + here.search;
        return /^https?:$/.test(url.protocol) && !(samePage && el.getAttribute("href")?.includes("#"));
      } catch {
        return false;
      }
    };

    const isSubmit = (el: Element): el is HTMLButtonElement =>
      el.matches("input[type=submit], input[type=image]") ||
      (el.tagName === "BUTTON" && (el as HTMLButtonElement).type === "submit");
    const isVisible = (el: Element): boolean => el.checkVisibility?.() ?? true;
    const describe = (el: Element): FieldInfo => ({
      type: (el.getAttribute("type") ?? "").toLowerCase(),
      blob: [
        ...["type", "autocomplete", "name", "id", "placeholder"].map((name) => el.getAttribute(name) ?? ""),
        ...(el.matches("[contenteditable]") ? [el.getAttribute("aria-label") ?? ""] : names(el)),
      ].join(" "),
    });
    const formFields = (form: HTMLFormElement): FieldInfo[] =>
      [...form.elements].filter((el) => el.matches(FIELD) && isVisible(el)).map(describe);

    const result: Activation = { names: [], fields: [], frame: false };

    if (how === "fill") {
      const control = start.matches(FIELD) ? start : (start.closest("label")?.control ?? start);
      result.fields.push(describe(control));
      return result;
    }

    const trigger = (el: Element): void => {
      if (isPlainLink(el)) return;
      result.names.push(...names(el));
      if (isSubmit(el) && el.form) result.fields.push(...formFields(el.form));
    };

    // The element and everything it bubbles through.
    let handled = false;
    for (let el: Element | null = start; el; el = up(el)) {
      if (el.matches(CONTROL)) {
        handled = true;
        trigger(el);
      } else if (el.matches(FIELD)) {
        handled = true;
      } else if (el.tagName === "LABEL") {
        const control = (el as HTMLLabelElement).control;
        if (control) handled = true;
        if (control?.matches(CONTROL)) trigger(control);
      }
    }
    // No real control around it: a short text on a bare element may still be a scripted button.
    if (!handled) {
      for (let el: Element | null = start; el; el = up(el)) {
        const text = textOf(el).trim();
        if (text.length > 60) break;
        if (el === start || getComputedStyle(el).cursor === "pointer") result.names.push(text);
      }
    }

    if (how === "click") {
      // A click lands on the centre, which can be any control inside a container.
      const children = below(start);
      children.filter((el) => el.matches(CONTROL)).forEach(trigger);
      if (!handled) {
        for (const el of children) {
          if (el.closest(`${CONTROL}, label`) || getComputedStyle(el).cursor !== "pointer") continue;
          const text = textOf(el).trim();
          if (text.length <= 60) result.names.push(text);
        }
      }
      result.frame = [start, ...children].some((el) => el.matches("iframe, frame, object, embed"));
      return result;
    }

    // Enter in a field submits its form, or is handled by a script next to the closest button.
    if (start.matches(FIELD) && !start.matches("textarea, [contenteditable]")) {
      const form = (start as HTMLInputElement).form;
      let scope: Element = start;
      for (let el: Element | null = start; el && !form; el = up(el)) {
        scope = el;
        if (below(el).some((child) => child.matches(CONTROL) && !isPlainLink(child))) break;
      }
      const all = form
        ? [...(form.getRootNode() as Document | ShadowRoot).querySelectorAll("button, input")].filter(
            (el) => isSubmit(el) && el.form === form,
          )
        : below(scope).filter((el) => el.matches(CONTROL));
      all.forEach(trigger);
      const nearby = form ? formFields(form) : below(scope).filter((el) => el.matches(FIELD) && isVisible(el)).map(describe);
      result.fields.push(...nearby, describe(start));
    }
    return result;
  };
  // Locator and ElementHandle have the same evaluate signature here, but not a common type.
  return (target as Locator).evaluate(read as (el: Element, arg: typeof how) => Activation, how);
}
