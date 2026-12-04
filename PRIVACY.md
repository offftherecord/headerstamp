# HeaderStamp privacy policy

_Last updated: 2026-12-04_

HeaderStamp adds, changes or removes HTTP request headers according to rules that you create.

## What the extension stores

- **Your rules**: the header names, values and URL patterns you enter. They are stored only in your browser, in `chrome.storage.local`, and stay on your device.
- **Status information**: whether the extension is switched on, and any error Chrome reported when applying your rules. This is also stored locally.

Header values are stored **unencrypted** in your browser profile. Don't put credentials in a rule on a computer you share.

## What the extension sends

HeaderStamp has no servers and collects no data. It does not track you, run analytics or send your rules anywhere. The only network effect is the one you configure: the headers in your rules are added to (or removed from) the requests your browser was already making, and they go only to the sites your rules match.

## Permissions

- `declarativeNetRequest`: lets Chrome apply your header rules to requests.
- `storage`: saves your rules locally.
- Access to all sites (`<all_urls>`): Chrome only changes a request's headers if the extension has access to that site. Because a rule can apply to any URL you choose, access to all sites is needed. The extension never reads page content.

## Exported files

If you export your rules, the file is saved where you choose. You can export without header values so that tokens or keys aren't included.

## Contact

Open an issue at https://github.com/offftherecord/headerstamp/issues.
