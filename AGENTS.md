# AGENTS.md: Wellness Reminder

<!-- agent-protocol:start -->
> **Maintainer notes.** If a `STATUS.md` file exists in this folder, read it before any change and update it before you finish. It holds private working notes and is not part of this repository: never commit it, and never copy from it into tracked files.
<!-- agent-protocol:end -->

This is the single source of agent instructions for every tool. `CLAUDE.md` and `GEMINI.md` only point here. Edit this file, never those.

## 1. What this is

A privacy first desktop app that reminds you to drink water, move and stretch during the workday. Electron, React 19, TypeScript, Tailwind 4 and Vite, with a macOS menu bar item. It can also run in the browser for development. MIT. Built from source: there is no published download yet.

## 2. Source of truth docs

- `README.md`: features, setup and the privacy promise. If the code and the privacy promise disagree, the code is wrong.

## 3. Commands

```
pnpm install
pnpm dev
pnpm desktop:dev
pnpm typecheck
pnpm build
pnpm desktop:package
```

`pnpm dev` runs the browser version on http://localhost:5173. `pnpm desktop:dev` runs the real app. `pnpm desktop:package` writes the `.dmg` and `.zip` to `artifacts/wellness-reminder/dist/`.

## 4. Architecture map

- `artifacts/wellness-reminder/electron/main.cjs`: window, IPC handlers, app lifecycle.
- `artifacts/wellness-reminder/electron/scheduler.cjs`: reminders, focus session, quiet hours, settings changes.
- `artifacts/wellness-reminder/electron/store.cjs`: reads and writes the one local settings file.
- `artifacts/wellness-reminder/electron/tray.cjs`: menu bar item.
- `artifacts/wellness-reminder/electron/preload.cjs`: the `window.wellness` bridge.
- `artifacts/wellness-reminder/src/`: React interface. `src/config.ts` holds the types and every default value.
- `artifacts/wellness-reminder/build/`: packaging hook and ad-hoc signing.

## 5. Non negotiable rules

- No network calls, accounts, analytics or cloud sync. Everything stays on the user's computer.
- Only today's counts, the next reminder and the settings are saved. Never store a history.
- Keep `contextIsolation` and `sandbox` on and `nodeIntegration` off. The interface talks to the app only through `preload.cjs`.
- The dev and preview servers listen on `127.0.0.1` only.

## 6. Conventions

- pnpm only. Shared package versions live in the `catalog` in `pnpm-workspace.yaml`. Older pnpm versions do not raise them with `pnpm update`, so edit them there.
- TypeScript strict in `src/`. The Electron files are CommonJS (`.cjs`).

## 7. Release, deploy and store sync

- The version is in the root `package.json` and `artifacts/wellness-reminder/package.json`. Keep both the same. Do not change it or publish a release unless the maintainer asks.
- Builds are signed ad-hoc, not with an Apple Developer ID, so macOS warns people who download a build.

## 8. Known gaps and hazards

- `build/sign-adhoc.sh` looks optional but is not: without it macOS never shows the app's notifications.
- `electron/assets/trayTemplate.png` does not exist. `tray.cjs` draws a fallback icon.
- On start the app syncs "launch at login" with macOS and uses the real settings file. Test with a separate home folder if you also use the installed app.
- There are no automated tests yet.

## 9. Definition of done

- `pnpm typecheck` and `pnpm build` pass.
- For a change in `electron/`, run `pnpm desktop:dev` and check the app by hand.
- `README.md` updated when a feature or the privacy behaviour changes.
