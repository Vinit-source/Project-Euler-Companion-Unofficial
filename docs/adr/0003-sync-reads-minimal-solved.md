# Sync reads minimal=solved, not the progress page

Sync used to download the signed-in `/progress` page (about 585 KB) and read the solved cells from its HTML. When asked, the Project Euler team replied that this is unnecessary: `minimal=solved` and `minimal=profile` give a member's solve history, and `minimal=connected` names the signed-in member. Sync now reads `minimal=solved`, which lists each solved problem as `id##date time` (about 24 bytes a problem), and the sign-in check reads `minimal=connected`. `minimal=profile` was not chosen. Its content type is `text/html` even though the body is plain text. Its fields are unnamed and carry more personal data. It encodes problems by position in a bit string, while `minimal=solved` names them.

## Consequences

- A signed-out request gets an empty `200` from both minimal pages, and so does a member with nothing solved. An empty `minimal=solved` is therefore followed by `minimal=connected`, which tells the two apart.
- It is not known whether these pages renew an expired session from `keep_alive` the way HTML pages do. Before Sync treats a member as signed out and clears the stored session, it asks `/about`. If that page shows a session, nothing is changed and Sync reports the reply as unrecognised.
- `parseProgress` and its fixtures stay, because the progress page is the only bulk source of problem difficulty (PLAN section 3) for a later version.
