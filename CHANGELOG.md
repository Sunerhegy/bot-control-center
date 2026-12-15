# Changelog

All notable changes to this project are documented here.
Format: [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) · Versioning: [SemVer](https://semver.org/).

## [Unreleased]

## [1.5.0] - 2026-12-15

### Added
- "Check for updates" button on the start page (all bots) and on every game page (that bot only). It compares the installed files with the latest commit on GitHub and installs new versions of stopped bots. Settings and learned data stay, and a failed update restores the old version.
- The dashboard can update itself. The new version is built and tested next to the running one, then the app restarts. Running bots keep running.
- Optional `bot.repo` in the manifest names the GitHub repo of a bot. Without it the dashboard looks for `<owner>/<id>-bot`.
- A file named `.entwicklung` in the bots folder or in a bot folder marks a development copy that updates never overwrite.

## [1.4.1] - 2026-12-15

### Fixed
- The installer failed with "Build failed" when the install path contained a space or an umlaut, for example because of the Windows user name.

## [1.4.0] - 2026-12-15

### Added
- Start buttons per profile: a bot can list `quick_start` entries in its manifest. Each one starts the bot in that profile, or switches a running bot to it.

### Changed
- Restarting a bot with a profile also makes that profile the active one for the next start.

## [1.3.0] - 2026-12-15

### Added
- Quick toggles: a bot can list on/off settings under `quick_toggles` in its manifest. They appear as switches in the account header, change only that one setting and keep the active profile. With `accounts` a switch is shown only for the listed accounts.

## [1.2.0] - 2026-12-12

### Added
- Start option `--home=<folder>`: run the desktop app with its own configuration folder, for example a second dashboard next to a test installation.

### Changed
- A bot that has already run is not locked when an update adds a setup assistant. "Start over" in the assistant makes the setup mandatory again.
- The AI supervisor never starts season or battle pass tasks.

### Fixed
- Chat commands such as "phone done" also work when a bot offers the task only as a button.
- The displayed dashboard version matches the release.

## [1.1.0] - 2026-12-11

### Added
- Open bot questions are shown above all tabs of an account, not only in the Live tab, with the latest screenshot next to the question when the bot provides one.
- Account rows on the game screen show an open question as a link that opens the account and scrolls to the question.
- README: architecture diagram that shows the watchdog as a separate service that checks the control center and every bot (English and German).

### Changed
- Neutral example names in the self-test, log format and setting-path samples.

## [1.0.0] - 2026-12-04

### Added
- First public release.
- Empty dashboard that fills itself: every bot installer adds its tile, uninstalling removes it again.
- Setup assistant (`manifest.setup`): ordered steps with checks, one-click actions, live view and an "Ask the AI" button; a bot can only start once its setup is complete.
- `setup_helfer.py` with 15 ready-made checks and actions (Steam, MuMu Player instances, Google sign-in, Play Store, app install, screenshots).
- Bot generator `npm run new-bot` with templates for Android (MuMu + Play Store), Steam and empty bots, including installer, uninstaller and English texts.
- Local Ollama watchdog with escalation levels L1–L4 and a chat that knows the setup progress.
- German and English interface.
- Installer for Windows (`Install.bat`) that never overwrites a foreign shortcut with the same name.
