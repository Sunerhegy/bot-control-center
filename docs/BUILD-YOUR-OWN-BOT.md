# Build your own bot

🇩🇪 Deutsche Fassung: [EIGENE-BOTS.md](EIGENE-BOTS.md)

Bot Control Center is a standard for bots that run around the clock. The dashboard itself knows no game at all. Every bot brings:

- its **description**: tile, settings, accounts, task flow, translations (Markdown/YAML in the vault)
- its **setup assistant**, which walks new users step by step to the first start
- its **installer**, which registers the bot in the dashboard and installs a missing dashboard first

## Your own bot in 3 minutes

You need the dashboard repository and Node.js.

```
npm run new-bot -- --id my-game --name "My Game" --art android --paket com.company.game
```

| Option | Meaning |
|---|---|
| `--id` | game ID (lower case, digits, hyphens); becomes the folder name. Required |
| `--name` | display name in the dashboard. Required |
| `--art` | `android` (game in the MuMu emulator), `steam` (PC game via Steam) or `leer` (no assistant) |
| `--paket` | Android package name, only with `--art android` (in the Play Store URL after `id=`) |
| `--steam-appid` | Steam app ID, only with `--art steam` (in the Steam store URL) |
| `--ziel` | target folder. The default is `../<id>` next to the dashboard folder |

Then:

1. Run **`Install.bat`** in the new folder. The bot shows up as a tile in the dashboard right away.
2. Click the tile. The **setup assistant** opens and walks you through emulator or Steam, sign-in, game install and game account.
3. Write your game logic in **`bot/spiel.py`**, in the `schritt()` method.

Running `Install.bat` again updates the bot. The user's accounts and presets are kept.

## Bot layout

```
my-game/
├─ main.py                  entry point: dashboard link, start/pause/stop, loop
├─ bot/spiel.py             YOUR game logic (schritt() is called over and over)
├─ requirements.txt         Python packages (installed into a private .venv)
├─ obsidian/                copied into the vault on install
│  ├─ manifest.yaml         tile, start command, task flow, metrics, setup assistant (setup:)
│  ├─ settings-schema.yaml  settings the dashboard shows as a form
│  ├─ presets/              ready-made settings sets
│  ├─ accounts/main.md      first account
│  ├─ data/                 the bot's knowledge (e.g. modes)
│  └─ i18n/en.json          English texts (German → English)
├─ installer/               install.ps1, uninstall.ps1, pip_ipv4.py
├─ Install.bat / Uninstall.bat
```

What the bot reports to the dashboard (in `bot/spiel.py` via `self.link`):

```python
self.link.update(activity="Fighting in the arena", loop_node_id="arena")  # state + flow node
self.link.update(progress={"rounds": 3}, metrics={"wins": 2})            # numbers
self.link.log("info", "arena", "Win!")                                    # history
self.link.screenshot(png_bytes)                                           # live view
answer = self.link.ask("Unknown dialog – continue?", ["Yes", "No"])       # ask user/watchdog
speed = self.link.get("allgemein.tempo")                                  # setting from the dashboard
```

The exact file formats are described in [BOT-STANDARD.md](BOT-STANDARD.md), [SCHEMA.md](SCHEMA.md) and [BOT-ANBINDUNG.md](BOT-ANBINDUNG.md) (German).

## The setup assistant

The assistant lives in the manifest under `setup:`. Until it is complete, the dashboard does not start the bot. The tile shows the progress, e.g. `🧭 Setup 2/6`, and a click opens the assistant.

It works through the steps **in order**. A step can only run once all required steps before it are done. Automatic actions only run when the user clicks them.

```yaml
setup:
  intro: "The assistant sets up everything My Game needs."
  steps:
    - id: emulator
      title: Install the Android emulator (MuMu Player)
      description: "Download **MuMu Player** and install it.\n\nThe dashboard detects the installation automatically."
      command: "{python}"
      check: ["{shared}/setup_helfer.py", "mumu"]
      open: "https://www.mumuplayer.com/"
      open_label: Open MuMu website
      poll_s: 5
```

### Step fields

| Field | Meaning |
|---|---|
| `id`, `title`, `description` | ID, heading, text (paragraphs with `\n\n`, `**bold**`, links become clickable) |
| `kind` | `auto` (the dashboard does it at the click of a button), `manual` (the user does something and confirms) or `input` (the user enters a value) |
| `command` | program for check/run/screenshot. The default is the bot's start command, usually `"{python}"` |
| `check` | check command: exit code 0 means done, and the last output line is shown as the message |
| `run`, `run_label` | action button, e.g. start the emulator or open the Play Store |
| `open`, `open_label` | link or URI (`https://…`, `steam://…`), opened in the default program |
| `screenshot` | command that writes an image to `{out}`. It is shown as a live view every 2 s, e.g. the Play Store sign-in inside the emulator |
| `field` | for `input`: `{ key, label, placeholder, type }`. The value is written to the settings of all accounts |
| `confirm_label` | label of the confirm button for `manual` |
| `optional` | the step may be skipped |
| `poll_s`, `timeout_s` | check interval and maximum run time in seconds |

### Placeholders

| Placeholder | becomes |
|---|---|
| `{python}` | Python from the bot's `.venv` (otherwise `python`) |
| `{shared}` | the dashboard's `shared/python`, home of `setup_helfer.py` |
| `{setting:key}` | current setting value, e.g. `{setting:emulator.instanz}` |
| `{out}` | target file for `screenshot` |

### Ready-made checks: `setup_helfer.py`

You don't need your own check code. All commands are bilingual and use only the Python standard library.

| Command | checks / does |
|---|---|
| `file <path>` · `command <name>` · `python-paket <module>` | file, program or Python module present? |
| `einstellung <key>` | setting set? |
| `steam` · `steam-app <appid>` | Steam or a Steam game installed? |
| `mumu` · `mumu-instanz <n>` · `mumu-laeuft <n>` | MuMu installed? Instance exists? Android running? |
| `mumu-start <n>` | start the instance and wait until Android is ready |
| `google-konto <n>` | Google account signed in inside the emulator? |
| `app <n> <package>` · `play-store <n> <package>` · `app-start <n> <package>` | app installed? Open its Play Store page? Start the app? |
| `bild <n> <file.png>` | screenshot of the instance (for `screenshot`) |

The generator ships ready-made assistants for `android` and `steam`, see `templates/bot-vorlage/setup/`. The Android flow is:

1. Install the emulator
2. Choose an instance
3. Start the emulator
4. Sign in to the Play Store (with live view and a "create account" hint)
5. Install the game
6. Set up the game account

If users get stuck, they click **❓ Ask the AI**. The local watchdog knows where the assistant stands and explains the next step.

## Two languages

The interface switches with DE / EN. Write the bot's texts (manifest, settings, assistant) in German and put the English versions in `obsidian/i18n/en.json` as pairs `"German text": "English text"`. For descriptions, use the full text including `\n\n` and `**`. The generator already adds the translations for the assistant steps.

## Publishing

- A bot is its own repository with an `Install.bat`. If the dashboard is missing on the user's PC, the installer downloads it from the GitHub repository in `package.json → bcc.repo` (`$DashboardRepo` in the installer).
- `.venv/`, `__pycache__/` and personal data don't belong in the repository. The `.gitignore` created by the generator covers the essentials.
