# Welcome to your Expo app 👋

This is an [Expo](https://expo.dev) project created with [`create-expo-app`](https://www.npmjs.com/package/create-expo-app).

## Get started

1. Install dependencies

   ```bash
   npm install
   ```

2. Start the app

   ```bash
   npx expo start
   ```

In the output, you'll find options to open the app in a

- [development build](https://docs.expo.dev/develop/development-builds/introduction/)
- [Android emulator](https://docs.expo.dev/workflow/android-studio-emulator/)
- [iOS simulator](https://docs.expo.dev/workflow/ios-simulator/)
- [Expo Go](https://expo.dev/go), a limited sandbox for trying out app development with Expo

You can start developing by editing the files inside the **app** directory. This project uses [file-based routing](https://docs.expo.dev/router/introduction).

## Background GPS on a phone

Use Expo Go for foreground recording. For locked-screen or background GPS, build and install the app on a physical phone with the native location configuration. Set up the backend and `.env.local` first using the [root setup guide](../README.md).

Run `npm ci` in `mobile`, then build for your device:

- **iPhone** requires a Mac with Xcode and device signing configured. Run `npx expo run:ios --device` and select your iPhone.
- **Android** requires Android Studio and the Android SDK. Enable USB debugging, connect your phone, and run `npx expo run:android --device`. From Windows PowerShell, use `npx.cmd`.

See [Expo's local build guide](https://docs.expo.dev/guides/local-app-development/) for the platform setup.

1. Start a trip in the installed app. Grant foreground and background location access. The background setting is **Always** on iPhone or **Allow all the time** on Android.
2. Confirm that the Drive screen says **Background recording: on**. Lock the phone and move for a short interval.
3. Unlock the phone and stop the trip. Check that it saves and that the route includes the segment travelled while locked.

The background task records GPS. Motion readings can pause while the app is suspended, and the trip metadata records those gaps.

### Record the locked-screen and battery test

Test on the native development build with the phone unplugged. Record the phone
model, OS, build or commit, and starting battery percentage. Note when you lock
and unlock the screen. After stopping the trip, record the ending battery
percentage and check the saved route in History.

| Evidence | Result |
| --- | --- |
| Phone model, OS, build or commit | |
| Background recording showed On before locking | |
| Locked duration | |
| Starting and ending battery percentages and percentage-point change | |
| Saved route includes the segment travelled while locked | |
| Gaps in the locked segment or save errors | |

Post the results to AB#69. If the displayed battery level stays the same, record
a zero-point change over the test duration.

## Get a fresh project

When you're ready, run:

```bash
npm run reset-project
```

This command will move the starter code to the **app-example** directory and create a blank **app** directory where you can start developing.

### Other setup steps

- To set up ESLint for linting, run `npx expo lint`, or follow our guide on ["Using ESLint and Prettier"](https://docs.expo.dev/guides/using-eslint/)
- If you'd like to set up unit testing, follow our guide on ["Unit Testing with Jest"](https://docs.expo.dev/develop/unit-testing/)
- Learn more about the TypeScript setup in this template in our guide on ["Using TypeScript"](https://docs.expo.dev/guides/typescript/)

## Learn more

To learn more about developing your project with Expo, look at the following resources:

- [Expo documentation](https://docs.expo.dev/): Learn fundamentals, or go into advanced topics with our [guides](https://docs.expo.dev/guides).
- [Learn Expo tutorial](https://docs.expo.dev/tutorial/introduction/): Follow a step-by-step tutorial where you'll create a project that runs on Android, iOS, and the web.

## Join the community

Join our community of developers creating universal apps.

- [Expo on GitHub](https://github.com/expo/expo): View our open source platform and contribute.
- [Discord community](https://chat.expo.dev): Chat with Expo users and ask questions.
