# Changelog

All notable changes to HeaderStamp are listed here. Versions follow `manifest.json`.

## Unreleased

### Security
- Rule fields from storage and imported files are rebuilt with fixed types. Unknown keys are dropped, and wrong types fail validation instead of reaching Chrome.
- If Chrome rejects any rule, the extension no longer keeps the previous rules active. It clears them and re-adds valid rules one at a time, then shows which rules were rejected.
- Imported rules are added disabled, after a preview that flags invalid and risky rules. Import no longer changes the master switch.
- The options page warns about sensitive headers (Cookie, Authorization, Origin, …), secret-looking values sent to all traffic or over plain http://, and any regex that isn't clearly limited to a single host.
- Names, values and regexes reject invisible formatting characters such as bidi overrides.
- Export offers to leave out header values.
- Regex matching in the popup and tester runs in a worker with a timeout, so a slow pattern can't freeze the UI.
- Header values reject all control characters except tab. Field lengths, import size and rule counts are capped.
- Removed the `tabs` and `declarativeNetRequestFeedback` permissions and the debug logging of matched URLs.

### Fixed
- A toggle made in the popup is no longer lost when the options page is saved. Both write under a shared lock. Edits made in another options tab now show a conflict banner instead of being overwritten.
- The badge shows the number of rules actually applied, `!` or `ERR` when there are problems, and `OFF` when disabled.
- Regex rules are always case-insensitive, whatever the Chrome version, and the tester matches the same way.

### Added
- Accessibility: labelled toggles and buttons, linked error messages, live status regions, and focus that stays in place when the list re-renders.
- End-to-end tests in Chromium (Playwright), unit tests for rule syncing, Biome linting, a packaging script that only accepts expected file types, a version check, and GitHub Actions CI with actions pinned to commit SHAs.
- Privacy policy and Web Store listing notes.

## 0.1.0

- First version: header rules for all traffic or by regex, with a popup and options page.
