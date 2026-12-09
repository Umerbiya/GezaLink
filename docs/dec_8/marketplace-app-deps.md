# marketplace-app: dependencies that look unreferenced

Written by dec-8 module M7 (DEAD-005). **Nothing was changed** in `marketplace-app/package.json` or its lockfile: they hold another person's uncommitted work. Versions below are the working-tree values on 2026-12-09.

Method: `git grep -nF "<name>" -- src app.json babel.config.js metro.config.js eas.json` in `marketplace-app/`. A name with no hit is "unreferenced". `npx expo-doctor` was **not run** (it needs the network and the app's `npm install` state), so the second list is unverified.

## Removable: no reference in `src`, `app.json` plugins or any config file

| Package | Version | Note |
|---|---|---|
| `@expo/ui` | `~58.1.0` | no import |
| `base64-arraybuffer` | `^1.0.2` | no import |
| `expo-glass-effect` | `~58.0.6` | no import |
| `expo-symbols` | `~58.0.5` | no import |

Remove with `npm uninstall @expo/ui base64-arraybuffer expo-glass-effect expo-symbols` from `marketplace-app/`, then `npx tsc --noEmit && npm test`.

## Check before removing: no import, but a plausible implicit role

None of these is imported in `src` or named in `app.json` `plugins`. Each may still be required by a peer dependency or by native config. Run `npx expo-doctor` and rebuild before removing.

| Package | Version | Why it may still be needed |
|---|---|---|
| `expo-system-ui` | `~58.0.7` | `app.json` sets `"userInterfaceStyle": "automatic"`; Android needs `expo-system-ui` for that setting to take effect (prebuild warns without it). Likely **keep**. |
| `expo-updates` | `~58.0.23` | `app.json` has a `runtimeVersion` block and `eas.json` has build `channel`s: OTA updates look configured. Likely **keep**. |
| `react-native-worklets` | `0.13.0` | Peer dependency of `react-native-reanimated` `4.7.1` (Reanimated 4 split worklets out). Likely **keep**. |
| `react-native-screens` | `~4.30.1` | Peer dependency of `expo-router` and React Navigation. Likely **keep**. |
| `react-dom` | `19.3.0` | Peer dependency of `react-native-web` / `expo-router` web output (`react-native-web` is a dependency). Likely **keep**. |
