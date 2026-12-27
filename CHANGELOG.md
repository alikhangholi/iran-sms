# Changelog

## 2.0.0 — 2026-12-27

### Breaking changes

- **FarazSMS** now uses FarazSMS's own API (`api.farazsms.com`) instead of `ippanel.com`, which is a different company. Its config takes `apiKey` in place of `username` and `password`. Get the key, line number and pattern codes from your FarazSMS panel. The old config throws `INVALID_PARAMS`.
- **FarazSMS** bulk sends return the same `messageId` for every recipient, because the API gives one id per send. `getStatus` answers for all of them together.

### Features

- **FarazSMS** `send` now honours `sendAt`. v1 ignored it and sent right away.

### Fixes

- **FarazSMS** `getCredit` returns the balance in rial (the API answers in Toman).

Other providers are unchanged.

## 1.0.0 — 2026-06-04

### Features

- **KavehNegar** provider — send, bulk send, pattern SMS, delivery status, credit check
- **SMS.ir** provider — send, bulk send, verify SMS, delivery status, credit check
- **FarazSMS** provider — send, bulk send, pattern SMS, delivery status, credit check
- **Ghasedak** provider — send, bulk send, OTP SMS, delivery status, credit check
- **Safe mode** — `safe: true` config option returns `SmsResult<T>` instead of throwing
- **Phone normalizer** — handles all Iranian mobile number formats (`09xx`, `9xx`, `+98xx`, `0098xx`, `98xx`)
- **Zero runtime dependencies** — uses Node.js 18 built-in `fetch`
- **Full TypeScript** — strict mode, all types exported
