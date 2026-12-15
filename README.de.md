<p align="center">
  <img src=".sunerhegy/banner.svg" alt="Bot Control Center" width="100%" />
</p>

<p align="center"><samp>Windows 10/11 · Node.js 20+ · MIT · 100% vibe coded</samp></p>
<p align="center"><samp><a href="README.md">English</a> · <b>Deutsch</b></samp></p>

Bot Control Center ist eine Desktop-App für Windows, die Spiele-Bots installiert, startet und rund um die Uhr beaufsichtigt. Die App selbst kennt kein Spiel. Jeder Bot beschreibt sich in YAML- und Markdown-Dateien, und sein eigener Installer trägt ihn ins Dashboard ein.

<p align="center">
  <img src=".sunerhegy/screenshot-de.png" alt="Bot-Seite eines laufenden Demo-Bots: Emulator-Bild, Schleifenschritt, Runden und Siege, Steuerung und Live-Log" width="100%" />
</p>

> [!NOTE]
> Dieses Projekt steht in keiner Verbindung zu einem Spielehersteller und wird von keinem unterstützt. Das Automatisieren eines Spiels kann gegen dessen Nutzungsbedingungen verstoßen und zu Kontosperren führen. Benutzung auf eigene Gefahr.

## Was es kann

- **Startet leer und füllt sich selbst.** Jeder Bot-Installer fügt seine Kachel hinzu, auch während die App offen ist. Wird der Bot deinstalliert, verschwindet die Kachel.
- **Einrichtungs-Assistent.** Beim ersten Klick führt ein neuer Bot durch alles, was er braucht: MuMu Player installieren und starten, im Play Store anmelden (mit Live-Bild aus dem Emulator), Spiel installieren, Spielkonto anlegen. Starten lässt sich der Bot erst, wenn alle Schritte erledigt sind.
- **Live-Steuerung.** Start, Pause und Stopp, Live-Bild, Ablaufgrafik, Verlauf und Einstellungsformulare, die aus dem YAML-Schema des Bots entstehen.
- **Lokaler KI-Watchdog (optional).** Ein Ollama-Modell beaufsichtigt alle Bots und eskaliert in vier Stufen: erneut prüfen, Neustart, Push-Meldung, Fall für den Nutzer. Im Chat beantwortet es Fragen, auch „wie geht es weiter?“ während der Einrichtung.
- **Aktualisiert sich selbst.** „Nach Updates suchen“ vergleicht die App und jeden installierten Bot mit GitHub und spielt neue Versionen ein. Einstellungen und gelernte Daten bleiben, nach einem fehlgeschlagenen Update ist die alte Version wieder da.
- **Eigene Bots bauen.** `npm run neuer-bot` legt einen Bot mit Installer, Uninstaller und Einrichtungs-Assistent an, für Android, Steam oder als leere Vorlage.
- **Deutsch und Englisch.** Umschalten oben rechts. Bots bringen ihre eigenen Übersetzungen mit.
- **Alles lokal.** Keine Cloud, kein Konto. Die Daten liegen als normale Dateien in einem Vault-Ordner, den auch Obsidian öffnen kann.

## So funktioniert es

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset=".sunerhegy/architecture-de.svg" />
    <img src=".sunerhegy/architecture-de-light.svg" alt="Grafik: Das Control Center liest die Vault und steuert die Bots, die Bots spielen, ein eigener Watchdog prüft Control Center und jeden Bot und eskaliert in vier Stufen" width="100%" />
  </picture>
</p>

Jeder Bot verbindet sich mit dem Hub und meldet Zustand, Live-Bild, Logs und Fragen. Der Hub liest das Manifest des Bots aus dem Vault und baut daraus Kachel, Einstellungsformular, Ablaufgrafik und Einrichtungs-Assistenten. Prüfungen im Assistenten sind einfache Befehle: Exitcode 0 heißt erledigt, die letzte Ausgabezeile sieht der Nutzer.

Der Watchdog hängt nicht im Datenweg. Er läuft als eigener Dienst und prüft alle 90 Sekunden jeden laufenden Bot: zu lange still, in einer Schleife, immer dieselbe Warnung. Er antwortet mit genau einer Aktion aus einer festen Liste (Neustart, Pause, Fortsetzen, Melden), prüft danach, ob das Problem weg ist, und eskaliert sonst. Code aus dem Modell führt er nie aus, und einen von dir gestoppten Bot startet er nie.

| Teil | Technik |
|:--|:--|
| Hub | Node.js, WebSocket (`ws`), Dateiüberwachung (`chokidar`), YAML |
| App | React 19, Vite, Tailwind CSS, React Flow, Electron |
| Bot-Anbindung | `shared/python/dashboard_link.py` für Python oder jedes Programm, das das [WebSocket-Protokoll](docs/WS-PROTOKOLL.md) spricht |
| Einrichtungs-Prüfungen | `shared/python/setup_helfer.py`: 15 Befehle, nur Python-Standardbibliothek |
| Watchdog | Heartbeat-Regeln in `watchdog/rules.yaml`, lokales Sprachmodell über Ollama (Standard `qwen3.5:4b`) |

## Installation

1. Das neueste [Release](../../releases/latest) herunterladen (oder *Code → Download ZIP*) und entpacken.
2. `Install.bat` doppelklicken.
3. Einen Bot installieren, z. B. den [ShellShock-Live-Bot](https://github.com/Sunerhegy/shellshock-live-bot). Seine Kachel erscheint, und der Einrichtungs-Assistent übernimmt.

Voraussetzungen: Windows 10 oder 11, [Node.js](https://nodejs.org) 20 oder neuer (der Installer bietet die Installation an). Optional: [Ollama](https://ollama.com) für den KI-Watchdog.

Der Installer kopiert die App nach `%LOCALAPPDATA%\Programs\BotControlCenter`, baut sie, führt einen Selbsttest aus, legt Konfiguration und Vault-Ordner (`Dokumente\BotControlCenter-Vault`) an und erstellt die Verknüpfung „Bot Control Center“. Zeigt eine Verknüpfung mit diesem Namen schon woanders hin, bleibt sie unangetastet, und die neue heißt „Bot Control Center (BCC)“.

Optionen: `Install.bat -Ziel D:\Apps\BCC` installiert in einen anderen Ordner, `-KeineVerknuepfung` lässt die Desktop-Verknüpfung weg, `-OhneStart` öffnet die App danach nicht. Ein erneuter Aufruf von `Install.bat` aktualisiert die App, Bots und Daten bleiben erhalten. `Uninstall.bat` entfernt die App und ihre eigenen Verknüpfungen, `-AllesLoeschen` zusätzlich die Konfiguration. Der Vault-Ordner bleibt immer bestehen.

## Benutzung

- Die App öffnest du über die Desktop-Verknüpfung oder `Start-Dashboard.bat`. `Start-Web.bat` stellt sie unter http://127.0.0.1:4790 für den Browser bereit.
- Auf eine Kachel klicken. Ist die Einrichtung noch nicht fertig, öffnet sich der Assistent. Sonst kommst du auf die Bot-Seite mit **Just Play**, **Custom**-Einstellungen, Live-Bild und Verlauf.
- Alles funktioniert ohne KI. Für den Watchdog `ollama pull qwen3.5:4b` ausführen und im Chat unten rechts den **KI**-Schalter einschalten. Die KI antwortet in der eingestellten Sprache.

## Konfiguration

`%USERPROFILE%\.bot-control-center\config.json`

Für ein zweites Dashboard mit eigenen Daten startest du die App mit `--home=<Ordner>`; in dem Ordner liegt dann ihre `config.json`.

| Einstellung | Standard | Bedeutung |
|:--|:--|:--|
| `hub.port` | `4790` | Port des Hubs, der Watchdog nutzt den nächsten |
| `hub.open_lan` | `false` | Zugriff von anderen Geräten im Netzwerk erlauben |
| `obsidian_vault` | `Dokumente\BotControlCenter-Vault` | Daten-Ordner, je Bot ein Unterordner |
| `ai.enabled` | `false` | Lokale KI an oder aus, auch im Chat schaltbar |
| `ai.model` | `qwen3.5:4b` | Ollama-Modell |
| `ui.language` | `de` | `de` oder `en` |
| `ui.notify_from_level` | `3` | Ab dieser Watchdog-Stufe kommt eine Benachrichtigung |

## Eigene Bots bauen

```text
npm run neuer-bot -- --id mein-spiel --name "Mein Spiel" --art android --paket com.firma.spiel
```

`--art` ist `android` (MuMu-Emulator und Play Store), `steam` (mit `--steam-appid`) oder `leer`. Danach im neuen Ordner `Install.bat` ausführen und die Spiellogik in `bot/spiel.py` schreiben. Die ganze Anleitung steht in [docs/EIGENE-BOTS.md](docs/EIGENE-BOTS.md). Dateiformate: [BOT-STANDARD](docs/BOT-STANDARD.md), [SCHEMA](docs/SCHEMA.md), [BOT-ANBINDUNG](docs/BOT-ANBINDUNG.md).

## Projektaufbau

```text
bot-control-center/
├─ dashboard-core/
│  ├─ server/      Hub: REST + WebSocket, Einrichtungs-Assistent, Chat
│  ├─ ui/          React-App
│  └─ electron/    Desktop-Fenster
├─ watchdog/       Aufsichtsregeln und Ollama-Watchdog
├─ shared/         Typen, Vault-Zugriff, JSON-Schemas, Python-Anbindung und Einrichtungs-Prüfungen
├─ templates/      Bot-Vorlage für `npm run neuer-bot`
├─ examples/       Demo-Bot mit Simulator, kein echtes Spiel nötig
├─ installer/      install.ps1, uninstall.ps1, update.ps1
├─ docs/           Architektur, Bot-Standard, Protokoll, Anleitungen
└─ Install.bat
```

Entwicklung: `npm install`, `npm run build`, `npm test` für den Selbsttest, `npm run desktop` für das Fenster.

## Danke

- [React](https://react.dev), [Vite](https://vite.dev), [Tailwind CSS](https://tailwindcss.com), [React Flow](https://reactflow.dev), [dnd kit](https://dndkit.com), [Electron](https://www.electronjs.org) (MIT)
- [ws](https://github.com/websockets/ws), [chokidar](https://github.com/paulmillr/chokidar), [yaml](https://github.com/eemeli/yaml) (MIT, ISC)
- [Ollama](https://ollama.com), lokale Modell-Laufzeit (MIT), nicht mitgeliefert
- Die Oberfläche folgt den unslop-Leitlinien von Damir Sokolovsky ([@heydamir](https://x.com/heydamir), CC BY 4.0)

## Lizenz

MIT © 2026 Sunerhegy, siehe [LICENSE](LICENSE).

<p align="center"><sub><a href="https://github.com/Sunerhegy">Sunerhegy</a> · Don't play. Manage your games.</sub></p>
