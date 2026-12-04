# HeaderStamp

A Chrome (Manifest V3) extension that adds, overrides or removes HTTP request headers, on all traffic or only on URLs that match a regex.

## Install (unpacked)

1. Open `chrome://extensions` and turn on **Developer mode**.
2. Click **Load unpacked** and select this folder.
3. Pin the toolbar icon. The badge shows how many rules are active, `OFF` when disabled, and `!` or `ERR` when Chrome rejected rules.

## Usage

- **Popup**: has the master on/off switch and a toggle for each rule. A green dot means the rule applies to the current tab. Rules that are invalid or were rejected by Chrome are marked.
- **Options page** (*Edit rules*): add, edit, reorder, duplicate and delete rules, then click **Save**.
  - **Operation**: `set` replaces the header, `append` adds to it, and `remove` strips it.
  - **Apply to**: either all traffic or URLs matching a regex. Each regex rule has a test box for checking URLs.
  - Rules higher in the list win when two of them touch the same header.
  - **Import/Export JSON** backs up or shares rules (see the security notes below).

## How it works

The extension uses `chrome.declarativeNetRequest` dynamic rules with `modifyHeaders`, so Chrome applies the headers natively and no JS runs per request. Rules are stored in `chrome.storage.local`. Whenever storage changes, the service worker compiles them and applies them.

`resourceTypes` is always set explicitly. When it is left out, DNR skips top-level page loads (`main_frame`).

If Chrome rejects any rule, it normally keeps the *previous* rule set. HeaderStamp fails closed instead: it clears all rules, re-adds them one at a time, and reports the ones Chrome rejected on the options page and in the popup.

### Code layout

| File | Role |
|---|---|
| `src/rules.js` | Rule model, sanitizing, validation, risk warnings, compiling rules to DNR. No `chrome.*` calls. |
| `src/sync.js` | Applies stored rules to DNR and updates the badge. Takes Chrome APIs as parameters so it can be tested. |
| `src/storage.js` | Storage helpers shared by the popup and options page. |
| `src/match.js`, `src/match-worker.js` | Run user regexes in a worker with a timeout. |
| `src/ui.js` | Small DOM helpers (banners, focus restore, dialogs). |
| `src/background.js` | Service worker: connects `sync.js` to Chrome events. |
| `src/options.*`, `src/popup.*` | The two pages. |

## CORS and WebSockets

These results come from testing on Chromium 156 with a rule that applies to all traffic and a page making requests to a second origin. The e2e tests check the same behaviour.

- **The added header never triggers a CORS preflight.** Chrome decides whether to send a preflight before the extension's header is added, so a cross-origin request that would otherwise be "simple" stays simple.
- **The target server doesn't need to allow the header.** The header is sent and the request succeeds even when the server's `Access-Control-Allow-Headers` doesn't list it.
- **Preflights get the header too.** When the page's own code causes a preflight, the `OPTIONS` request carries the header as well. The header doesn't appear in `Access-Control-Request-Headers`. This matters if a server or gateway handles `OPTIONS` separately, for example for auth or routing.
- **The header is sent even when CORS blocks the response.** The server still receives the request with the header; CORS only stops the page from reading the reply.
- **WebSockets have no preflight.** The connection starts with a GET that asks to switch protocols, and that GET carries the header. This works because rules include the `websocket` request type.

## Security notes

- **Header values are stored unencrypted** in your browser profile. Don't put credentials in a rule on a computer you share.
- **An all-traffic rule sends its value to every site**, including over plain `http://`. Use a regex scope for anything secret. The options page warns when a rule looks risky: sensitive headers such as `Cookie`, `Authorization` and `Origin`, secret-looking values on all traffic, and regexes that aren't anchored or that match lookalike hosts.
- **Treat imported rule files like code.** A rule file can change cookies or auth headers on every site. Imports show a preview and are always added disabled, so you have to enable each rule yourself.
- **Exports can contain secrets.** Export offers to leave out header values.

## Limits & gotchas

- Regexes use **RE2** syntax, so lookarounds and backreferences don't work. Matching is case-insensitive. The options page checks each regex with `isRegexSupported` before saving.
- Chrome allows up to 5,000 dynamic rules and 1,000 regex rules. The options page enforces both.
- DevTools may not show DNR-added headers under "Request Headers". To check them, use an echo endpoint such as `https://httpbin.org/headers`.
- Requests from other extensions and `chrome://` pages are not modified.
- In older Chrome versions, `append` only works for a fixed list of headers. If Chrome rejects such a rule, it is marked as rejected and the other rules still apply.

## Development

Requires Node 22.2 or later.

```sh
npm install
npm test              # unit tests (rules, sync)
npm run test:e2e      # loads the extension in Chromium and checks real requests
npm run lint          # Biome
npm run package       # builds dist/headerstamp-<version>.zip for the Web Store
```

`test:e2e` uses Playwright's Chromium (`npx playwright install chromium`). To use a system Chromium instead, set `CHROMIUM_PATH=/usr/bin/chromium`. Branded Google Chrome 137+ ignores `--load-extension`, so it can't run these tests.

**Releasing:** run `npm version patch` (or `minor`/`major`). This also updates `manifest.json`, and CI checks that the two versions match. Then run `npm run package` and upload the zip. `docs/store-listing.md` has the permission justifications, and `PRIVACY.md` is the privacy policy.

CI (GitHub Actions) runs lint, the version check, unit tests and e2e tests, and uploads the packaged zip as a build artifact.

## License

MIT. See [LICENSE](LICENSE).
