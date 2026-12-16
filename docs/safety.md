# Safety rules

A page can show the agent a "Buy now" button or a login form, and its text can try to talk the agent into using them. The server does not rely on the agent resisting. It enforces some limits itself.

They reduce accidents. They are not a guarantee against a page built to defeat them.

## Clicks and key presses

`browser_click`, and `browser_press` with Enter or Space, refuse a control named as a payment or account action. Examples: pay, buy, checkout, place order, sign in, register, log out, subscribe, delete account, change password. There is no override.

The server checks every name the control has: visible text, accessible name, title, image text and button value. It also checks what else the action would reach:

- the elements around the one picked, and any controls inside it
- the control a label belongs to
- for Enter in a field, the buttons of the form it would submit, or the closest buttons if there is no form

It also refuses:

- submitting a form that has a visible password or card field, whatever its button is called
- clicking an area that contains an iframe. The agent has to pick an element inside the frame
- pressing more than one ordinary key at once, and Alt with a character, because pages can bind those to any button
- sending Enter, Space or text to an element that cannot take keyboard focus, because the key would go somewhere else

A link that only loads another page is exempt, even if it is called "Sign in", so that the page can be inspected. `javascript:` links, same-page `#` links and links dressed as buttons are not exempt.

Tests: [`src/bypass.test.ts`](../src/bypass.test.ts) runs 61 ways around these rules and the typing rules below, plus 12 ordinary actions that must keep working. A local server records whether the action really happened. The name patterns are tested in [`src/safety.test.ts`](../src/safety.test.ts).

## Typing

`browser_fill` refuses password, card, security code and bank number fields unless `allowSensitive` is set. `browser_press` refuses to type into them at all. Detection uses the field's type, label, name, id, placeholder and autocomplete hint. A field with none of these hints is not caught.

`allowSensitive` is set by the agent, so it is only as safe as the instruction to use it when you ask. It does not let the agent submit the form.

## `ALLOWED_HOSTS`

When set, the main page can only go to the hostnames listed. Matching is exact: `www.example.com` and `example.com` are different. Ports and schemes are not compared.

This covers URLs the agent opens, links, script redirects, new tabs, and every step of an HTTP redirect, including after a form is submitted. A blocked request is stopped before it is sent, the tab stays where it was, and `browser_navigate` or `browser_click` returns an error naming the host.

Not covered:

- images, scripts, background requests and iframes, which can load from other hosts
- a new tab that redirects before the check is attached to it. The request may be sent; the tab is then moved to `about:blank`

Tests: [`src/redirects.test.ts`](../src/redirects.test.ts).

## Page text

Page text is wrapped in `<untrusted-page-content>`, and the `audit_website` prompt tells the agent not to follow instructions inside it. That depends on the agent doing as it is told. No test covers it.

## What gets through

- A payment button with an unrelated name or in another language, unless its form has a visible password or card field.
- Any ordinary link or direct URL, even if opening it does something.
- A page that runs its own script on an ordinary click, changes after the check, or hides controls in a closed shadow root.

The checks run inside the server process, not in a separate sandbox.
