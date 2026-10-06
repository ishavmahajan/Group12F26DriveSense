# DriveSense

Mobile driver analytics proof of concept for SENG71000 — Systems Analysis and Design.

DriveSense is planned to let drivers manually record trips using smartphone location and motion readings, review routes, and receive rule-based driving scores. Parents will be able to view results for authorized linked drivers.

## Current status

The development tools are set up:
- Expo starter app tested on a physical iPhone.
- Express backend with a working `/health` endpoint.
- Backend TypeScript configuration.
- Supabase project connection verified through its Auth settings endpoint.

App login, database tables, recording, maps, scoring, driver linking, and the mobile-to-backend connection are not implemented yet. The Supabase connection test does not test database reads or writes.

## Technology stack

| Tool | Purpose |
| --- | --- |
| React Native + Expo | Mobile interface and development tools |
| TypeScript | Mobile and backend code |
| Node.js + Express | API and planned trip analysis |
| Supabase | Hosted PostgreSQL database and planned authentication |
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
git clone https://github.com/ishavmahajan/DriveSense.git
cd DriveSense
code .
```

Complete GitHub authentication if prompted. Do not run `git init` or create another Expo app: cloning downloads the existing project and Git history.

## 3. Run the mobile app

From the DriveSense root folder:

```powershell
cd mobile
npm.cmd ci
npx.cmd expo login
npx.cmd expo start
```

Sign in to Expo Go on your phone and Expo CLI on your PC using the same Expo account. Each teammate can use their own account; it does not need to match the project owner's account.

Connect the phone and PC to the same Wi-Fi. Scan the QR code using the iPhone Camera app or the scanner in Expo Go on Android. The starter screen currently says "Welcome to Expo".

Keep this terminal running. Press Ctrl+C to stop it.

## 4. Configure and run the backend

Open a second terminal at the DriveSense root:

```powershell
cd backend
npm.cmd ci
```

Create a file named `.env` directly inside `backend`, beside `package.json`. Add:

```env
SUPABASE_URL=YOUR_SHARED_PROJECT_URL
SUPABASE_PUBLISHABLE_KEY=YOUR_SHARED_PUBLISHABLE_KEY
```

Ask the project owner for the current shared project's URL and publishable key. Replace the placeholders with real values, save the file, and keep the setting names exactly as shown. Do not use `NEXT_PUBLIC_` prefixes with the current code.

Everyone uses the same Supabase project. A separate project is not needed. The current setup does not need a database password or secret/service-role key. `.env` is excluded from Git; never commit credentials.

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

Open http://localhost:3000/health in your PC browser. Expected response:

```json
{"message":"Backend is working!"}
```

The backend restarts when you save changes. Press Ctrl+C to stop it.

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
| Missing Supabase settings | Confirm `backend/.env` is saved, both values are filled, and names match the example. Run the test from `backend`. |
| Expo asks you to sign in | Sign into Expo Go and Expo CLI with the same account. |
| Expo port is already in use | Stop the earlier server with Ctrl+C, or accept another port and scan the new QR code. |
| Package audit warnings | Review them with the team; avoid running `npm audit fix --force` blindly because it can introduce breaking changes. |
| Phone cannot reach the backend | `localhost` on a phone refers to the phone. Mobile-to-backend networking still needs to be configured. |

## Planned scope

- User registration, login, and profiles.
- Manual trip start/stop and permission handling.
- Location, speed, and acceleration recording.
- Persistent trip history and route display through an external mapping service.
- Speeding, harsh acceleration, and harsh braking detection using defined rules.
- Trip scores and score history.
- Authorized parent-to-driver linking.

Automatic trip detection and production-scale deployment are outside the proof-of-concept scope.
