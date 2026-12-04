# Chrome Web Store listing notes

Answers for the Web Store developer dashboard. Keep them in step with `manifest.json` and `PRIVACY.md`.

## Single purpose

HeaderStamp modifies outgoing HTTP request headers (add, override or remove) according to rules the user creates, either on all traffic or on URLs matching a regex.

## Permission justifications

| Permission | Justification |
|---|---|
| `declarativeNetRequest` | Used to apply the user's header rules with Chrome's built-in `modifyHeaders` action. No requests are blocked or redirected. |
| `storage` | Stores the user's rules and the extension's on/off state locally. |
| Host permission `<all_urls>` | Chrome only modifies headers on requests to sites the extension can access. Users choose which URLs a rule applies to (any site, or a regex), so access to all sites is needed. The extension has no content scripts and does not read page content. |

## Data use disclosures

- Collects no user data. Nothing is sent to the developer or any third party.
- Privacy policy URL: https://github.com/offftherecord/headerstamp/blob/main/PRIVACY.md

## Still to do before submitting

- [ ] Final icons: the 16/48/128 px icons in `icons/` are placeholders.
- [ ] Screenshots (1280×800): the options page with a few rules, and the popup.
- [ ] Small promo tile (440×280).
- [ ] Store description, written from the README.
