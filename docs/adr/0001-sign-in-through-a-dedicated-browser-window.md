# Sign in through a dedicated browser window

Project Euler has no API, and its sign-in form has a CAPTCHA and cannot be embedded in a webview. To get the member's session we start a Chromium-based browser the member already has (Chrome, Edge or Brave) with a temporary profile, drive it over a pipe, let the member sign in by hand, and take only the projecteuler.net cookies from that window. We chose this over reading cookies from the member's everyday browser because that needs Keychain or Full Disk Access, exposes every site's cookies, looks like malware to security tools, and breaks whenever browsers tighten cookie storage.

## Considered Options

- **Read the everyday browser's cookie store.** No second login, but invasive permissions and unreliable across browsers. Rejected.
- **Have the member paste a session cookie.** Needs no browser, but teaches a habit phishing relies on. Left out of version 1.
- **Bundle or download a browser (Playwright, Puppeteer).** Works on every machine, but adds a large unverified download. Rejected; nothing is downloaded at runtime.

## Consequences

- Members with only Safari or Firefox cannot sign in. They are told a supported browser is needed.
- The member signs in once more, in a separate window, even if already signed in elsewhere.
- The debugging connection must stay a pipe, never a port, so no other local program can reach the window.
