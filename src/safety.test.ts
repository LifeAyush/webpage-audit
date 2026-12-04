import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import type { Locator } from "playwright";
import {
  assertActivationAllowed,
  assertAllowedHost,
  assertFillAllowed,
  isBlockedButtonName,
  isSensitiveFieldBlob,
} from "./safety.js";

// readField() uses `instanceof HTMLInputElement`, which only exists in a browser.
class FakeInput {}
(globalThis as Record<string, unknown>).HTMLInputElement = FakeInput;

describe("isBlockedButtonName", () => {
  test("blocks payment and account names", () => {
    assert.equal(isBlockedButtonName("Pay"), true);
    assert.equal(isBlockedButtonName("Sign in"), true);
    assert.equal(isBlockedButtonName("Create account"), true);
    assert.equal(isBlockedButtonName("Place order now"), true);
  });

  test("allows ordinary actions", () => {
    assert.equal(isBlockedButtonName("Details"), false);
    assert.equal(isBlockedButtonName("Learn more"), false);
    assert.equal(isBlockedButtonName(""), false);
  });
});

describe("isSensitiveFieldBlob", () => {
  test("detects password and payment metadata", () => {
    assert.equal(isSensitiveFieldBlob("password current-password", "password"), true);
    assert.equal(isSensitiveFieldBlob("text cc-number card", "text"), true);
    assert.equal(isSensitiveFieldBlob("text note", "text"), false);
  });
});

describe("assertAllowedHost", () => {
  afterEach(() => {
    delete process.env.ALLOWED_HOSTS;
  });

  test("allows any host when unset", () => {
    delete process.env.ALLOWED_HOSTS;
    assert.doesNotThrow(() => assertAllowedHost("https://example.com/"));
  });

  test("rejects hosts outside the allowlist", () => {
    process.env.ALLOWED_HOSTS = "example.com";
    assert.throws(() => assertAllowedHost("https://other.test/"), /ALLOWED_HOSTS/);
    assert.doesNotThrow(() => assertAllowedHost("https://example.com/path"));
  });
});

describe("isBlockedButtonName edge cases", () => {
  const blocked = [
    "PAY", "pay now", "Pay $19.99", "Payment", "Submit payment", "Complete purchase",
    "BUY NOW", "Buy it again", "Checkout", "Proceed to check-out", "Place your order",
    "Donate", "Subscribe", "SIGN IN", "Sign-in", "Signin", "Log-in", "Log In", "Sign  up",
    "Sign-up", "Create an account", "Register now",
  ];
  for (const name of blocked) {
    test(`blocks the wording variant "${name}"`, () => {
      assert.equal(isBlockedButtonName(name), true);
    });
  }

  test("blocks a name padded with newlines and tabs", () => {
    assert.equal(isBlockedButtonName("\n  Place\torder \n"), true);
  });

  test("allows whitespace-only names", () => {
    assert.equal(isBlockedButtonName("   \n\t "), false);
  });

  for (const name of ["Show details", "Next", "Search", "Add to cart", "Open menu"]) {
    test(`allows the harmless name "${name}"`, () => {
      assert.equal(isBlockedButtonName(name), false);
    });
  }
});

describe("isSensitiveFieldBlob edge cases", () => {
  test("flags type=password regardless of other metadata", () => {
    assert.equal(isSensitiveFieldBlob("harmless", "password"), true);
  });
  test("flags autocomplete current-password", () => {
    assert.equal(isSensitiveFieldBlob("text current-password", "text"), true);
  });
  test("flags autocomplete new-password", () => {
    assert.equal(isSensitiveFieldBlob("text new-password", "text"), true);
  });
  test("flags an underscore-separated field name like user_password", () => {
    assert.equal(isSensitiveFieldBlob("text user_password", "text"), true);
  });
  test("flags a camelCase-free id like loginPassword in lowercase form", () => {
    assert.equal(isSensitiveFieldBlob("text loginpassword", "text"), true);
  });
  test("flags card_number written with an underscore", () => {
    assert.equal(isSensitiveFieldBlob("text card_number", "text"), true);
  });
  test("flags cc-exp and cc-csc autocomplete tokens", () => {
    assert.equal(isSensitiveFieldBlob("text cc-exp", "text"), true);
    assert.equal(isSensitiveFieldBlob("text cc-csc", "text"), true);
  });
  test("flags cvv and cvc labels in uppercase", () => {
    assert.equal(isSensitiveFieldBlob("TEXT CVV", "text"), true);
    assert.equal(isSensitiveFieldBlob("TEXT CVC", "text"), true);
  });
  test("flags a placeholder that says Password", () => {
    assert.equal(isSensitiveFieldBlob("text Enter your Password", "text"), true);
  });
  test("flags passwd and pwd style names", () => {
    assert.equal(isSensitiveFieldBlob("text passwd", "text"), true);
    assert.equal(isSensitiveFieldBlob("text pwd", "text"), true);
  });
  test("allows ordinary fields like email and search", () => {
    assert.equal(isSensitiveFieldBlob("email email", "email"), false);
    assert.equal(isSensitiveFieldBlob("search q", "search"), false);
  });
});

type FakeInfo = Record<string, string>;

function fakeLocator(attrs: FakeInfo, tag: string, text = "") {
  return {
    evaluate: async (fn: (el: unknown) => unknown) => {
      const el = tag === "input" ? new FakeInput() : {};
      return fn(
        Object.assign(el, {
          tagName: tag.toUpperCase(),
          id: attrs.id ?? "",
          value: attrs.value ?? "",
          innerText: text,
          textContent: text,
          getAttribute: (key: string) => attrs[key] ?? null,
        }),
      );
    },
  } as unknown as Locator;
}

describe("assertFillAllowed", () => {
  test("refuses a type=password field by default", async () => {
    await assert.rejects(assertFillAllowed(fakeLocator({ type: "password" }, "input"), false), /Refusing to fill/);
  });
  test("refuses a text field with autocomplete=current-password", async () => {
    await assert.rejects(
      assertFillAllowed(fakeLocator({ type: "text", autocomplete: "current-password" }, "input"), false),
      /Refusing to fill/,
    );
  });
  test("refuses a password field whose name is renamed to look harmless but has a password placeholder", async () => {
    await assert.rejects(
      assertFillAllowed(fakeLocator({ type: "text", name: "q1", placeholder: "Your password" }, "input"), false),
      /Refusing to fill/,
    );
  });
  test("refuses a card field marked with autocomplete=cc-number", async () => {
    await assert.rejects(
      assertFillAllowed(fakeLocator({ type: "text", autocomplete: "cc-number" }, "input"), false),
      /Refusing to fill/,
    );
  });
  test("allows a password field when allowSensitive is explicitly true", async () => {
    await assert.doesNotReject(assertFillAllowed(fakeLocator({ type: "password" }, "input"), true));
  });
  test("allows an ordinary text field by default", async () => {
    await assert.doesNotReject(assertFillAllowed(fakeLocator({ type: "text", name: "city" }, "input"), false));
  });
});

describe("assertActivationAllowed", () => {
  test("refuses a button labelled Pay", async () => {
    await assert.rejects(assertActivationAllowed(fakeLocator({}, "button", "Pay")), /Refusing to activate/);
  });
  test("refuses an icon-only button whose aria-label says Buy now", async () => {
    await assert.rejects(
      assertActivationAllowed(fakeLocator({ "aria-label": "Buy now" }, "button", "")),
      /Refusing to activate/,
    );
  });
  test("prefers aria-label over visible text when naming a button", async () => {
    await assert.rejects(
      assertActivationAllowed(fakeLocator({ "aria-label": "Checkout" }, "button", "Go")),
      /Refusing to activate/,
    );
  });
  test("refuses an input type=submit whose value says Sign in", async () => {
    await assert.rejects(
      assertActivationAllowed(fakeLocator({ type: "submit", value: "Sign in" }, "input")),
      /Refusing to activate/,
    );
  });
  test("refuses an element with role=button labelled Place order", async () => {
    await assert.rejects(
      assertActivationAllowed(fakeLocator({ role: "button" }, "div", "Place order")),
      /Refusing to activate/,
    );
  });
  test("refuses a submit button inside a form", async () => {
    await assert.rejects(
      assertActivationAllowed(fakeLocator({ type: "submit" }, "button", "Create account")),
      /Refusing to activate/,
    );
  });
  test("still allows a link named Sign in so it can be inspected", async () => {
    await assert.doesNotReject(assertActivationAllowed(fakeLocator({ href: "/login" }, "a", "Sign in")));
  });
  test("allows a role=link element named Buy", async () => {
    await assert.doesNotReject(assertActivationAllowed(fakeLocator({ role: "link" }, "div", "Buy")));
  });
  test("allows a harmless button", async () => {
    await assert.doesNotReject(assertActivationAllowed(fakeLocator({}, "button", "Show details")));
  });
  test("ignores non-button elements even if their text matches", async () => {
    await assert.doesNotReject(assertActivationAllowed(fakeLocator({}, "p", "Pay")));
  });
});
