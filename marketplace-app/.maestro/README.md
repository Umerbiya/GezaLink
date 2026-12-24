# Maestro suite (physical Android device)

Run: `.maestro/run.sh` (needs `~/.maestro/bin/maestro`, `adb`, the phone authorised over USB).
Evidence goes to `qa-artifacts/run-<timestamp>/`.

## Safety rules (the installed app talks to PRODUCTION, `https://api.gezalink.et`, signed in to a real account)
- Never `clearState`, never sign out, never submit sign-in/sign-up, never tap a heart, **Message**, **Show phone**,
  Share, offers, viewings, Add Listing / wizard save, or any button that writes. Flows only read.
- Every flow starts with `subflows/start-app.yaml` (`launchApp` with `stopApp`), so a tap cannot land in another app.
- Flows that change device state (airplane mode) live in `disruptive/` and are run on their own.

## Selectors
The installed build exposes accessibility labels, not testIDs. Flows select by accessibility label or visible text.
`listing-card` and `home-search-button` testIDs exist in source for the next build.
