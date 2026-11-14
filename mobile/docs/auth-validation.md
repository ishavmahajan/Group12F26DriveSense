# AB#42 Authentication validation

## Setup

Copy `.env.example` to `.env.local` and set the Supabase URL and public publishable key. Never use a service role key. This story supports existing accounts only. Each test user must have a confirmed Supabase Auth account and a matching public.drivers row (driver_id = Auth user ID) in that project. Self-service signup and password recovery are not exposed until their complete flows are implemented. On a phone, set `EXPO_PUBLIC_API_URL` to the backend's reachable LAN address and ensure the backend listens on that interface. Restart Metro after environment changes.

Run `npm install`, `npm run test:auth`, `npm run lint`, and `npm run typecheck`. To regenerate stale Expo route types, run `node node_modules/expo/bin/cli customize tsconfig.json`.

Sessions persist in native SecureStore and web localStorage. Foregrounding resumes token refresh. Home, History, details, and Settings are protected. Sign-out applies to this device. Pending trips remain under their original account; legacy placeholder trips are never reassigned.

## Automated results

Six tests pass. They cover password sign-in/invalid credentials, persisted restore and local sign-out through the actual Supabase SDK with mocked HTTP, bearer headers, fresh-token lookup, missing-session and cross-account rejection, cancellation, session errors, and 401 without POST replay. TypeScript, Expo lint, and web, iOS, and Android bundle exports pass.

Validation fixes also cancel GPS watchers opened after unmount, retain interrupted GPS/motion data under its owner, and address existing theme and web tab type errors. Automated tests do not exercise native SecureStore, physical sensors, or live Supabase.

## Physical phone acceptance — NOT RUN

No connected phone or usable device tooling was available. AB#42 remains pending physical-device validation. Record phone model, OS, build/commit, date, and result for each case.

1. Cold-launch signed out; Home, History, details, and Settings navigation/deep links must show sign-in without private content.
2. Try empty fields, incorrect password, and offline sign-in. Verify useful errors, retry, duplicate-submit protection, password masking, and keyboard usability.
3. Sign in as existing account A. Open all tabs and a trip detail. Verify Settings shows A's email.
4. Force-close/reopen: restore A without flashing private content before restoration. Background/foreground after token expiry: requests should use refreshed credentials. Revoked refresh credentials should return to sign-in.
5. Record a trip: sign-out must be disabled. Stop and wait for uploads: sign-out becomes available. Verify bearer authorization on list, detail, and save requests without retaining tokens in evidence.
6. Stop offline: retain a pending trip. Sign out, force-close/reopen: remain signed out. Back gestures and deep links must not reopen private screens.
7. Sign in as B: A's cached history/pending trips must not appear or upload. Return to A: its pending trip must upload once with its original client ID.
8. Revoke the session or change accounts externally during recording/upload. Sensors must stop on unmount; interrupted trips remain local under A. B must never receive A's trip.
9. Sign out offline; if the provider reports a failure, remain signed in and allow retry after connectivity returns.

## Review follow-up

The login screen is limited to existing-account sign-in (AB#29 / AB#39). The unfinished Sign Up and Forgot Password entry points and their unused code have been removed. Signup needs trusted driver provisioning; password recovery needs a configured callback and a new-password screen before either is offered in the app.

Physical-device acceptance in AB#42 is still pending. Automated auth tests, typecheck, and lint do not replace those checks.
