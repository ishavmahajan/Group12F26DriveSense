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

## Development build (background location, AB#66)

Background location (recording while the screen is locked or you're in another app) does **not** work in Expo Go. Testing it needs a development build installed on a physical phone.

**iPhone (free Apple ID):** needs a Mac with Xcode and a USB cable.
1. `npm install`
2. `npx expo run:ios --device` and pick your iPhone. Sign in with your Apple ID in Xcode if asked, and set a bundle identifier when prompted.
3. On the iPhone, trust the developer in Settings → General → VPN & Device Management.
4. Free Apple ID builds stop opening after 7 days. Run step 2 again to reinstall.

**Android (free):** builds in the cloud with EAS from any computer.
1. `npx eas-cli@latest build --profile development --platform android`
2. Open the link it prints on the phone and install the app.

**Permissions:** when a trip starts, the app asks for location "While Using", then "Always". Without "Always", trips only record while the app is open, and Home shows how to turn it on in Settings.

**Tested on:** _fill in device, OS version and date after testing (AB#69)._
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
