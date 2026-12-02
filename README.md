# DriveSense

Mobile driver analytics proof of concept for SENG71000 — Systems Analysis and Design.

DriveSense lets drivers sign in, record trips using smartphone location and motion readings, and review saved trips and routes.

## Current status

The app supports existing driver accounts, offline trip storage, and upload retries. Recordings are capped at two hours and saved through the usual trip flow. Rule-based scoring is experimental and requires separate configuration. See [automatic scoring](docs/automatic-scoring.md) for the current scoring capabilities and setup.

## Technology stack

| Tool | Purpose |
| --- | --- |
| React Native + Expo | Mobile interface and development tools |
| TypeScript | Mobile and backend code |
| Node.js + Express | Trip API and assessment processing |
| Supabase | Hosted PostgreSQL database and authentication |
| Git + GitHub | Version history and team collaboration |

## 1. Install prerequisites

These instructions use Windows PowerShell.

Install:
- Node.js LTS: https://nodejs.org/en — the initial setup used Node 24 LTS.
- Git: https://git-scm.com/downloads
- VS Code: https://code.visualstudio.com
- Expo Go on your phone.

Restart VS Code after installing Node.js. Check:

```powershell
node --version
npm.cmd --version
git --version
```

The `.cmd` suffix avoids PowerShell script-policy errors. On macOS/Linux, use `npm` and `npx` instead of `npm.cmd` and `npx.cmd`.

## 2. Clone the repository

Accept the GitHub collaborator invitation first. Open a terminal in the folder where you want to keep the project, then run:

```powershell
git clone https://github.com/ishavmahajan/Group12F26DriveSense.git DriveSense
cd DriveSense
code .
```

Complete GitHub authentication if prompted. Do not run `git init` or create another Expo app: cloning downloads the existing project and Git history.

## 3. Configure Supabase and run the backend

For the shared Supabase project, confirm that the migrations in [backend/sql](backend/sql) have been applied through `015`. For a new project, apply `001` through `015` once in numeric order in the Supabase SQL Editor. For an existing project, apply only the migrations that are still pending.

Each driver needs a confirmed Supabase Auth email/password account and a matching row in `public.drivers`. The project owner can copy the user's ID from **Authentication → Users** and run this in the SQL Editor, replacing the placeholders:

```sql
INSERT INTO public.drivers (driver_id, name)
VALUES ('00000000-0000-0000-0000-000000000000', 'Test Driver')
ON CONFLICT (driver_id) DO NOTHING;
```

From the DriveSense root folder:

```powershell
cd backend
npm.cmd ci
```

Create a file named `.env` directly inside `backend`, beside `package.json`. Add:

```env
SUPABASE_URL=YOUR_SHARED_PROJECT_URL
SUPABASE_PUBLISHABLE_KEY=YOUR_SHARED_PUBLISHABLE_KEY
SUPABASE_SECRET_KEY=YOUR_SHARED_SECRET_KEY
NODE_ENV=development
ENABLE_DEV_TRIP_API=true
SCORING_MODE=rule_based
AUTO_SCORING_ENABLED=true
TOMTOM_SPEED_LIMITS_ENABLED=false
```

Ask the project owner for the project URL and both keys. Keep the secret key in `backend/.env` and use the publishable key in the mobile configuration. Keep credentials out of Git. For a physical phone, also add `HOST=0.0.0.0` to `backend/.env` and use a trusted local network. The default bind address, `127.0.0.1`, is for local testing.

To include posted speed limits in the demo, set `TOMTOM_SPEED_LIMITS_ENABLED=true` and add `TOMTOM_API_KEY` to `backend/.env` before starting the backend. Use the team's configured TomTom account. GPS smoothness is available without TomTom when the recording meets the scoring requirements.

Check that the file is ignored:

```powershell
git check-ignore .env
```

Expected output: `.env`.

Check TypeScript and the Supabase connection:

```powershell
npx.cmd tsc --noEmit
npx.cmd tsx src/test-supabase.ts
```

The TypeScript check should finish without errors. The connection test should print:

```text
Successfully connected to Supabase!
```

Start the backend:

```powershell
npm.cmd run dev
```

Open `http://127.0.0.1:3000/health` in your PC browser. Expected response:

```json
{"message":"Backend is working!"}
```

Check that the authenticated trip API is mounted. This request should return HTTP 401 without a sign-in token.

```powershell
curl.exe -i http://127.0.0.1:3000/trips
```

Keep this terminal running. Press Ctrl+C to stop it.

## 4. Configure and run the mobile app

Open another terminal at the DriveSense root folder:

```powershell
cd mobile
npm.cmd ci
if (-not (Test-Path .env.local)) { Copy-Item .env.example .env.local }
```

Set `EXPO_PUBLIC_SUPABASE_URL` and `EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY` in `mobile/.env.local` to the same project URL and publishable key used by the backend. For a physical phone, use `ipconfig` to find your PC's Wi-Fi IPv4 address, then set `EXPO_PUBLIC_API_URL` to that address with port 3000, for example `http://192.168.1.100:3000`. On a simulator, emulator, or local browser, remove that line to use the platform's local default.

```powershell
npx.cmd expo login
npx.cmd expo start
```

Connect your phone and PC to the same Wi-Fi network. Sign in to Expo Go and Expo CLI with the same Expo account, then scan the QR code. In DriveSense, sign in with the provisioned driver account. Record and stop a short trip, then check that it appears in **History**. This verifies sign-in, driver provisioning, and a database write through the app.

Use Expo Go for foreground recording. To test GPS while the screen is locked or another app is open, install a native debug build and grant background location access. See the [background GPS setup and phone test](mobile/README.md#background-gps-on-a-phone).

### Final demo

Record a trip, stop and save it, then open **History → Trip Details** to show the saved route. Open an existing scored trip to show the **Driving assessment** while the new trip is being processed.

When the backend is running with `SCORING_MODE=rule_based` and `AUTO_SCORING_ENABLED=true`, it automatically assesses saved trips from GPS speed readings. A numeric GPS score requires at least 60 seconds of recording, 0.5 km of usable travel, 30 seconds of usable moving time, and 70% usable GPS speed coverage. A recording with too little usable data stays saved and shows **Not enough data to score**. Use **Refresh assessment** if the score is queued.

With TomTom enabled, the assessment includes speeding where a road limit was confidently matched. The app displays the share of usable moving time with matched limits. Without matched limits, it shows GPS speed smoothness when the trip qualifies. Acceleration and braking in this score are estimates from GPS speed changes. Calibrated phone-motion scoring is deferred beyond the final demo.

## Project folders

```text
DriveSense/
  mobile/                  Expo mobile app
    src/app/               App screens and navigation
  backend/
    src/index.ts           Express server and health endpoint
    src/supabase.ts        Supabase client configuration
    src/test-supabase.ts   Connection check
    tsconfig.json          TypeScript settings
    .env                   Local settings, excluded from Git
```

Run mobile commands inside `mobile` and backend commands inside `backend`. The terminal prompt shows your current folder. If it already ends in `mobile`, do not run `cd mobile` again.

## Team workflow

Set your Git commit identity once if you have not already:

```powershell
git config --global user.name "Your Name"
git config --global user.email "YOUR_VERIFIED_GITHUB_EMAIL"
```

Use a verified GitHub email or your GitHub private email. These commands label your commits; they do not sign you in.

Before starting a task, from the repository root with your existing work committed or stashed:

```powershell
git switch main
git pull --ff-only
git switch -c feature/your-task-name
```

After finishing your changes:

```powershell
git status
git add .
git commit -m "Describe your change"
git push -u origin feature/your-task-name
```

Check the files shown by `git status` before adding them. Open a pull request on GitHub and ask a teammate to review it before merging into `main`. Use a different branch name for each task.

After pulling changes that update a package lockfile, run `npm.cmd ci` in the affected folder while its development server is stopped.

Supabase dashboard access is separate from GitHub access. Ask the project owner for an invitation if you need to manage database tables or authentication settings.

## Common setup issues

| Issue | What to do |
| --- | --- |
| `node` is not recognized | Install Node.js and reopen all VS Code windows. |
| `npm.ps1` is blocked | Use `npm.cmd` and `npx.cmd`. |
| Missing Supabase settings | Check both keys and the project URL in `backend/.env`, then run the connection test from `backend`. |
| `/health` works but `/trips` returns 404 | Check the two trip API settings in `backend/.env` and restart the backend. |
| Sign-in works but trip upload fails | Check the database migrations and verify that the Auth user ID matches a row in `public.drivers`. |
| Expo asks you to sign in | Sign into Expo Go and Expo CLI with the same account. |
| Expo port is already in use | Stop the earlier server with Ctrl+C, or accept another port and scan the new QR code. |
| Package audit warnings | Review them with the team; avoid running `npm audit fix --force` blindly because it can introduce breaking changes. |
| Phone cannot reach the backend | Open `http://<PC Wi-Fi IP>:3000/health` on the phone. Check the LAN URL, `HOST`, shared Wi-Fi, and whether Windows Firewall allows port 3000 on the private network. |

## Planned scope

- User registration, login, and profiles.
- Manual trip start/stop and permission handling.
- Location, speed, and acceleration recording.
- Persistent trip history and route display through an external mapping service.
- Speeding, harsh acceleration, and harsh braking detection using defined rules.
- Trip scores and score history.
- Authorized parent-to-driver linking.

Automatic trip detection and production-scale deployment are outside the proof-of-concept scope.
