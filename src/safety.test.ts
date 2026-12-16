import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import { assertAllowedHost, isBlockedButtonName, isSensitiveFieldBlob } from "./safety.js";

// How these rules apply to real elements is tested in bypass.test.ts.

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
    "Delete my account", "Change password", "Cancel subscription", "Log out", "Unsubscribe", "Confirm order",
    "PayPal", "Continue with Google", "Start free trial", "Join", "P\u200bay", "\uff30\uff41\uff59",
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

  for (const name of ["Show details", "Next", "Search", "Add to cart", "Open menu", "Close", "Delete filter", "Join the discussion", "Order by date", "Display"]) {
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
  test("flags security code, bank and passcode fields", () => {
    for (const name of ["Security code", "IBAN", "routing_number", "passcode", "card no"]) {
      assert.equal(isSensitiveFieldBlob(`text ${name}`, "text"), true, name);
    }
  });
  test("allows names that only contain the letters cc-", () => {
    assert.equal(isSensitiveFieldBlob("text acc-name", "text"), false);
  });
  test("allows ordinary fields like email and search", () => {
    assert.equal(isSensitiveFieldBlob("email email", "email"), false);
    assert.equal(isSensitiveFieldBlob("search q", "search"), false);
  });
});
