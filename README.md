# HeaderStamp

A Chrome (Manifest V3) extension that adds custom HTTP request headers to all traffic or only to URLs that match a regex.

## Install (unpacked)

1. Open `chrome://extensions` and turn on **Developer mode**.
2. Click **Load unpacked** and select this folder.
3. Pin the toolbar icon. The badge shows how many rules are active, or `OFF`.

## Usage

- **Popup**: has the master on/off switch and a toggle for each rule. A green dot means the rule applies to the current tab.
- **Options page** (*Edit rules*): add, edit, reorder, duplicate and delete rules, then click **Save**.
  - **Operation**: `set` replaces the header, `append` adds to it, and `remove` strips it.
  - **Apply to**: either all traffic or URLs matching a regex. Each regex rule has a test box for checking URLs.
  - Rules higher in the list win when two of them touch the same header.
  - Use **Import/Export JSON** to back up or share rules.

## How it works

The extension uses `chrome.declarativeNetRequest` dynamic rules with `modifyHeaders`, so Chrome applies the headers natively and no JS runs per request. Rules are stored in `chrome.storage.local`. The service worker (`src/background.js`) compiles them with `toDnrRules()` (`src/rules.js`) whenever storage changes.

`resourceTypes` is always set explicitly. When it is left out, DNR skips top-level page loads (`main_frame`).

## CORS and WebSockets

These results come from testing on Chromium 156 with a rule that applies to all traffic and a page making requests to a second origin.

- **The added header never triggers a CORS preflight.** Chrome decides whether to send a preflight before the extension's header is added, so a cross-origin request that would otherwise be "simple" stays simple.
- **The target server doesn't need to allow the header.** The header is sent and the request succeeds even when the server's `Access-Control-Allow-Headers` doesn't list it.
- **Preflights get the header too.** When the page's own code causes a preflight, the `OPTIONS` request carries the header as well. The header doesn't appear in `Access-Control-Request-Headers`. This matters if a server or gateway handles `OPTIONS` separately, for example for auth or routing.
- **The header is sent even when CORS blocks the response.** The server still receives the request with the header; CORS only stops the page from reading the reply.
- **WebSockets have no preflight.** The connection starts with a GET that asks to switch protocols, and that GET carries the header. This works because rules include the `websocket` request type.

## Limits & gotchas

- Regexes use **RE2** syntax, so lookarounds and backreferences don't work. The options page checks each regex with `isRegexSupported` before saving.
- Chrome allows up to 5,000 dynamic rules and 1,000 regex rules.
- DevTools may not show DNR-added headers under "Request Headers". To check them, use an echo endpoint such as `https://httpbin.org/headers`.
- Requests from other extensions and `chrome://` pages are not modified.
- In older Chrome versions, `append` only works for a fixed list of headers. Use `set` if Chrome rejects it.

## Development

```sh
npm test   # node --test, unit tests for the rule compiler/validators
```

Rule matches are logged to the service worker console (`onRuleMatchedDebug`, unpacked only).

## License

MIT. See [LICENSE](LICENSE).
