<div align="center">
  <img src="artifacts/wellness-reminder/public/image.png" alt="Wellness Reminder Logo" width="200" />
  <h1>Wellness Reminder</h1>
  <p><a href="https://github.com/arif-js/Wellness-Reminder"><img src="https://img.shields.io/github/stars/arif-js/Wellness-Reminder?style=social" alt="GitHub stars" /></a></p>
</div>

A gentle, privacy-first desktop application designed to remind you to hydrate, move, and stretch during your workday. Built with React, Vite, and Electron.

## Features

- **Hydration Tracking**: Get reminded to drink a glass of water.
- **Movement Breaks**: Reminders to step away from your desk.
- **Stretch Resets**: Gentle nudges to stretch and release tension.
- **Focus Sessions**: Set a container of time for deep work, followed by a break.
- **Menu Bar Integration**: Runs quietly in the macOS menu bar. Check your next reminder, log progress, or snooze without opening the main window.
- **Privacy First**: Everything is stored locally on your machine. No cloud sync, no accounts, and yesterday's progress is automatically cleared.
- **Customizable**: Adjust reminder intervals, daily goals, and snooze lengths to fit your rhythm.
- **Quiet Hours**: Suppress notifications during off-hours or evenings.

## Tech Stack

- **Frontend**: React, TypeScript, Tailwind CSS, Vite
- **Desktop Environment**: Electron
- **Package Manager**: pnpm

## Getting Started

### Prerequisites

You'll need Node.js and **pnpm** installed to run and build this project.
*(Note: npm and yarn are blocked by a preinstall hook.)*

### Installation

Clone the repository and install dependencies:

```bash
pnpm install
```

### Development

You can run the app in browser mode (using `localStorage` and HTML notifications) or in full desktop mode (Electron).

**Browser Mode:**
```bash
pnpm dev
```

**Desktop Mode:**
```bash
pnpm desktop:dev
```

### Building for Production

To build the macOS DMG package:

```bash
pnpm desktop:package
```

This will run the build process and package the app into a `.dmg` and `.zip` file located in the `artifacts/wellness-reminder/dist/` directory.

You can also just run the production build directly:
```bash
pnpm desktop:run
```

## Security & Privacy

This application does not connect to any external APIs or cloud services. All configuration and daily progress data is stored locally in `~/Library/Application Support/Wellness Reminder/settings.json`.

## Support

If Wellness Reminder helped you, please consider giving it a star on GitHub.

Found a bug or have a suggestion? Open an [issue](https://github.com/arif-js/Wellness-Reminder/issues).

---
*a kinder workday.*
