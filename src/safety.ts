import type { Locator } from "playwright";

const BLOCKED_BUTTON = [
  /\bpay(ment|ments)?\b/i,
  /\bpurchase\b/i,
  /\bplace (your |my |the )?order\b/i,
  /\bdonate\b/i,
  /\bbuy\b/i,
  /\bsubscribe\b/i,
  /\bcheck ?out\b/i,
  /\bsign ?in\b/i,
  /\blog ?in\b/i,
  /\bsign ?up\b/i,
  /\bcreate (an |my |your )?account\b/i,
  /\bregister\b/i,
];

// Matched without word boundaries so names like user_password or loginPassword still count.
const SENSITIVE_FIELD = /(password|passwd|pwd|cvv|cvc|card[\s_-]?number|credit[\s_-]?card)/i;

/** True when an accessible name matches a payment or account-submit pattern. */
export function isBlockedButtonName(name: string): boolean {
  // Treat hyphens, underscores and dots as spaces so "Sign-in" and "check-out" match.
  const normalized = name.replace(/[-_.]+/g, " ").replace(/\s+/g, " ").trim();
  if (!normalized) return false;
  return BLOCKED_BUTTON.some((pattern) => pattern.test(normalized));
}

/** True when field metadata looks like a password or payment field. */
export function isSensitiveFieldBlob(blob: string, type = ""): boolean {
  const autocomplete = blob.toLowerCase();
  return (
    type === "password" ||
    autocomplete.includes("cc-") ||
    SENSITIVE_FIELD.test(blob)
  );
}

type FieldInfo = {
  tag: string;
  type: string;
  role: string;
  autocomplete: string;
  name: string;
  id: string;
  placeholder: string;
  label: string;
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
  const info = await readField(locator);
  const blob = `${info.type} ${info.autocomplete} ${info.name} ${info.id} ${info.placeholder} ${info.label}`;
  if (!isSensitiveFieldBlob(blob, info.type)) return;
  throw new Error(
    "Refusing to fill a password or payment field. Set allowSensitive only when the user explicitly asked to enter that value.",
  );
}

export async function assertActivationAllowed(locator: Locator): Promise<void> {
  const info = await readField(locator);
  const isLink = info.tag === "a" || info.role === "link";
  if (isLink) return;
  const isButton =
    info.tag === "button" ||
    info.role === "button" ||
    (info.tag === "input" && (info.type === "submit" || info.type === "button" || info.type === "image"));
  if (!isButton) return;
  const name = info.label.replace(/\s+/g, " ").trim();
  if (!isBlockedButtonName(name)) return;
  throw new Error(
    `Refusing to activate a payment or account button ("${name}"). A link with this name can still be opened for inspection.`,
  );
}

async function readField(locator: Locator): Promise<FieldInfo> {
  return locator.evaluate((el) => {
    const aria = el.getAttribute("aria-label")?.trim() ?? "";
    const value = el instanceof HTMLInputElement ? el.value || el.getAttribute("value") || "" : "";
    const text = "innerText" in el ? (el as HTMLElement).innerText : el.textContent || "";
    return {
      tag: el.tagName.toLowerCase(),
      type: (el.getAttribute("type") || "").toLowerCase(),
      role: (el.getAttribute("role") || "").toLowerCase(),
      autocomplete: (el.getAttribute("autocomplete") || "").toLowerCase(),
      name: (el.getAttribute("name") || "").toLowerCase(),
      id: (el.id || "").toLowerCase(),
      placeholder: (el.getAttribute("placeholder") || "").toLowerCase(),
      label: aria || value || text,
    };
  });
}
