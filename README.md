<p align="center">
  <img src=".sunerhegy/banner.svg" alt="Bot Control Center" width="100%" />
</p>

<p align="center"><samp>Windows 10/11 · Node.js 20+ · MIT · 100% vibe coded</samp></p>
<p align="center"><samp><b>English</b> · <a href="README.de.md">Deutsch</a></samp></p>

Bot Control Center is a Windows desktop app that installs, starts and supervises game bots that run around the clock. The app itself knows no game. Each bot describes itself in YAML and Markdown files, and its own installer adds it to the dashboard.

<p align="center">
  <img src=".sunerhegy/screenshot.png" alt="Bot page of a running demo bot: emulator view, loop step, rounds and wins, controls and live log" width="100%" />
</p>

> [!NOTE]
> This project is not affiliated with or endorsed by any game publisher. Automating a game can break its terms of service and lead to account restrictions. Use it at your own risk.

## What it does

- **Starts empty and fills itself.** Every bot installer adds its tile, even while the app is open. Uninstalling the bot removes the tile.
- **Setup assistant.** On the first click, a new bot walks you through what it needs: install MuMu Player, start it, sign in to the Play Store with a live view of the emulator, install the game, create the game account. The bot can only start once every step is done.
- **Live control.** Start, pause and stop, live view, task flow graph, history, and settings forms built from each bot's YAML schema.
- **Local AI watchdog (optional).** An Ollama model watches all bots and escalates in four levels: retry, restart, push alert, case for the user. It also answers questions in a chat, including "what do I do next?" during setup.
- **Updates itself.** "Check for updates" compares the app and every installed bot with GitHub and installs new versions. Your settings and learned data stay, and a failed update restores the old version.
- **Build your own bot.** `npm run new-bot` creates a bot with installer, uninstaller and setup assistant, for Android, Steam or as an empty template.
- **German and English.** Switch at the top right. Bots ship their own translations.
- **Everything local.** No cloud, no account. Data lives as plain files in a vault folder that Obsidian can open.

## How it works

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset=".sunerhegy/architecture.svg" />
    <img src=".sunerhegy/architecture-light.svg" alt="Diagram: the control center reads the vault and runs the bots, the bots play the games, a separate watchdog checks the control center and every bot and escalates in four steps" width="100%" />
  </picture>
</p>

Each bot connects to the hub and reports its state, live image, logs and questions. The hub reads the bot's manifest from the vault and builds the tile, the settings form, the flow graph and the setup assistant from it. Setup checks are plain commands: exit code 0 means done, and the last line of output is shown to the user.

The watchdog is not in the data path. It runs as its own service and checks every running bot every 90 seconds: silent for too long, stuck in a loop, the same warning again and again. It answers with one action from a fixed list (restart, pause, resume, report), checks afterwards whether the problem is gone, and escalates if it isn't. It never runs code from the model and never starts a bot that you stopped.

| Part | Built with |
|:--|:--|
| Hub | Node.js, WebSocket (`ws`), file watching (`chokidar`), YAML |
| App | React 19, Vite, Tailwind CSS, React Flow, Electron |
| Bot link | `shared/python/dashboard_link.py` for Python, or any program that speaks the [WebSocket protocol](docs/WS-PROTOKOLL.md) |
| Setup checks | `shared/python/setup_helfer.py`: 15 commands, Python standard library only |
| Watchdog | heartbeat rules in `watchdog/rules.yaml`, local model via Ollama (default `qwen3.5:4b`) |

## Install

1. Download the latest [release](../../releases/latest), or use *Code → Download ZIP*, and unzip it.
2. Double-click `Install.bat`.
3. Install a bot, for example the [ShellShock Live bot](https://github.com/Sunerhegy/shellshock-live-bot). Its tile appears and the setup assistant takes over.

Requirements: Windows 10 or 11, [Node.js](https://nodejs.org) 20 or newer (the installer offers to install it). Optional: [Ollama](https://ollama.com) for the AI watchdog.

The installer copies the app to `%LOCALAPPDATA%\Programs\BotControlCenter`, builds it, runs a self-test, creates the config and the vault folder (`Documents\BotControlCenter-Vault`) and adds a "Bot Control Center" shortcut. If a shortcut with that name already points somewhere else, it is left alone and the new one is called "Bot Control Center (BCC)".

Options: `Install.bat -Ziel D:\Apps\BCC` installs to another folder, `-KeineVerknuepfung` skips the desktop shortcut, `-OhneStart` doesn't open the app afterwards. Running `Install.bat` again updates the app and keeps bots and data. `Uninstall.bat` removes the app and its own shortcuts; `-AllesLoeschen` also deletes the config. The vault folder is always kept.

## Use

- Open the app with the desktop shortcut or `Start-Dashboard.bat`. `Start-Web.bat` serves it at http://127.0.0.1:4790 for a browser.
- Click a tile. If its setup isn't finished, the assistant opens. Otherwise you get the bot page with **Just Play**, **Custom** settings, live view and history.
- Everything works without AI. For the watchdog, run `ollama pull qwen3.5:4b` and turn on the **AI** switch in the chat at the bottom right. It answers in the selected language.

## Configuration

`%USERPROFILE%\.bot-control-center\config.json`

To run a second dashboard with its own data, start the app with `--home=<folder>`; the folder holds its `config.json`.

| Setting | Default | Meaning |
|:--|:--|:--|
| `hub.port` | `4790` | Port of the hub; the watchdog uses the next one |
| `hub.open_lan` | `false` | Allow access from other devices on the network |
| `obsidian_vault` | `Documents\BotControlCenter-Vault` | Data folder with one subfolder per bot |
| `ai.enabled` | `false` | Local AI on or off, also switchable in the chat |
| `ai.model` | `qwen3.5:4b` | Ollama model |
| `ui.language` | `de` | `de` or `en` |
| `ui.notify_from_level` | `3` | Watchdog level from which you get a notification |

## Build your own bot

```text
npm run new-bot -- --id my-game --name "My Game" --art android --paket com.company.game
```

`--art` is `android` (MuMu emulator and Play Store), `steam` (with `--steam-appid`) or `leer` (empty). Run `Install.bat` in the new folder and write the game logic in `bot/spiel.py`. The full guide is [docs/BUILD-YOUR-OWN-BOT.md](docs/BUILD-YOUR-OWN-BOT.md). File formats, in German: [BOT-STANDARD](docs/BOT-STANDARD.md), [SCHEMA](docs/SCHEMA.md), [BOT-ANBINDUNG](docs/BOT-ANBINDUNG.md).

## Project structure

```text
bot-control-center/
├─ dashboard-core/
│  ├─ server/      hub: REST + WebSocket, setup assistant, chat
│  ├─ ui/          React app
│  └─ electron/    desktop window
├─ watchdog/       supervision rules and Ollama watchdog
├─ shared/         types, vault access, JSON schemas, Python bot link and setup checks
├─ templates/      bot template used by `npm run new-bot`
├─ examples/       demo bot with a simulator, no real game needed
├─ installer/      install.ps1, uninstall.ps1, update.ps1
├─ docs/           architecture, bot standard, protocol, guides
└─ Install.bat
```

Development: `npm install`, `npm run build`, `npm test` for the self-test, `npm run desktop` for the window.

## Thanks

- [React](https://react.dev), [Vite](https://vite.dev), [Tailwind CSS](https://tailwindcss.com), [React Flow](https://reactflow.dev), [dnd kit](https://dndkit.com), [Electron](https://www.electronjs.org) (MIT)
- [ws](https://github.com/websockets/ws), [chokidar](https://github.com/paulmillr/chokidar), [yaml](https://github.com/eemeli/yaml) (MIT, ISC)
- [Ollama](https://ollama.com), local model runtime (MIT), not bundled
- The interface design follows the unslop guidelines by Damir Sokolovsky ([@heydamir](https://x.com/heydamir), CC BY 4.0)

## License

MIT © 2026 Sunerhegy. See [LICENSE](LICENSE).

<p align="center"><sub><a href="https://github.com/Sunerhegy">Sunerhegy</a> · Don't play. Manage your games.</sub></p>
