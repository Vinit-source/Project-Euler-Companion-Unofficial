# Security

Euler Companion signs in to Project Euler on your behalf and stores its session cookies in VS
Code's SecretStorage, so security reports are taken seriously.

## Reporting a vulnerability

Please report it privately through GitHub: on this repository, open **Security → Report a
vulnerability**. Do not open a public issue for it.

Include what you found, how to reproduce it, and which version of the extension you used. You will
get a reply as soon as possible, and a fix will be released before the problem is made public.

## What the extension promises

- It contacts only `https://projecteuler.net`, with no telemetry.
- You sign in yourself in a separate browser window with a temporary profile; your password is
  never seen or stored. Only the two session cookies are kept, in SecretStorage.
- Cookies, tokens and submitted answers are never written to logs or to disk.
- Problem pages are shown with scripts disabled and a strict Content Security Policy.
- Your solutions run only in trusted workspaces, without a shell, and stop at a time limit.

`docs/safety-checklist.md` lists where each of these is enforced in the code and which test covers
it.
