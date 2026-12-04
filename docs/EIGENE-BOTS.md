# Eigene Bots bauen

🇬🇧 English version: [BUILD-YOUR-OWN-BOT.md](BUILD-YOUR-OWN-BOT.md)

Das Bot Control Center ist ein Standard für Bots, die rund um die Uhr laufen. Das Dashboard selbst kennt kein einziges Spiel. Jeder Bot bringt mit:

- seine **Beschreibung**: Kachel, Einstellungen, Accounts, Ablauf, Übersetzungen (Markdown/YAML im Vault)
- seinen **Einrichtungs-Assistenten**, der neue Nutzer Schritt für Schritt bis zum ersten Start führt
- seinen **Installer**, der den Bot ins Dashboard einträgt und ein fehlendes Dashboard selbst mitinstalliert

## In 3 Minuten zum eigenen Bot

Voraussetzung: das Dashboard-Repository und Node.js.

```
npm run neuer-bot -- --id mein-spiel --name "Mein Spiel" --art android --paket com.firma.spiel
```

| Option | Bedeutung |
|---|---|
| `--id` | Spiel-ID (klein, Ziffern, Bindestriche), wird zum Ordnernamen. Pflicht |
| `--name` | Anzeigename im Dashboard. Pflicht |
| `--art` | `android` (Spiel im MuMu-Emulator), `steam` (PC-Spiel über Steam) oder `leer` (ohne Assistent) |
| `--paket` | Android-Paketname, nur bei `--art android` (steht in der Play-Store-Adresse hinter `id=`) |
| `--steam-appid` | Steam-App-ID, nur bei `--art steam` (steht in der Steam-Shop-Adresse) |
| `--ziel` | Zielordner. Standard ist `../<id>` neben dem Dashboard-Ordner |

Danach:

1. **`Install.bat`** im neuen Ordner ausführen. Der Bot erscheint sofort als Kachel im Dashboard.
2. Auf die Kachel klicken. Der **Einrichtungs-Assistent** öffnet sich und führt durch Emulator bzw. Steam, Anmeldung, Spielinstallation und Spielkonto.
3. Spiellogik in **`bot/spiel.py`** schreiben, in der Methode `schritt()`.

Erneutes Ausführen von `Install.bat` aktualisiert den Bot. Accounts und Presets des Nutzers bleiben dabei erhalten.

## Aufbau eines Bots

```
mein-spiel/
├─ main.py                  Einstieg: Verbindung zum Dashboard, Start/Pause/Stopp, Schleife
├─ bot/spiel.py             DEINE Spiellogik (schritt() wird immer wieder aufgerufen)
├─ requirements.txt         Python-Pakete (landen in einer eigenen .venv)
├─ obsidian/                wird beim Installieren in den Vault kopiert
│  ├─ manifest.yaml         Kachel, Start-Befehl, Ablauf, Metriken, Einrichtungs-Assistent (setup:)
│  ├─ settings-schema.yaml  Einstellungen, die das Dashboard als Formular anzeigt
│  ├─ presets/              fertige Einstellungs-Sätze
│  ├─ accounts/main.md      erstes Konto
│  ├─ data/                 Wissen des Bots (z.B. Modi)
│  └─ i18n/en.json          englische Texte (Deutsch → Englisch)
├─ installer/               install.ps1, uninstall.ps1, pip_ipv4.py
├─ Install.bat / Uninstall.bat
```

Was der Bot dem Dashboard meldet (in `bot/spiel.py` über `self.link`):

```python
self.link.update(activity="Kämpft in der Arena", loop_node_id="arena")   # Zustand + Ablauf-Knoten
self.link.update(progress={"runden": 3}, metrics={"siege": 2})          # Zahlen
self.link.log("info", "arena", "Sieg!")                                  # Verlauf
self.link.screenshot(png_bytes)                                          # Live-Bild
antwort = self.link.ask("Dialog unbekannt – weiter?", ["Ja", "Nein"])    # Frage an Nutzer/Watchdog
tempo = self.link.get("allgemein.tempo")                                 # Einstellung aus dem Dashboard
```

Das genaue Format aller Dateien steht in [BOT-STANDARD.md](BOT-STANDARD.md), [SCHEMA.md](SCHEMA.md) und [BOT-ANBINDUNG.md](BOT-ANBINDUNG.md).

## Der Einrichtungs-Assistent

Der Assistent steht im Manifest unter `setup:`. Solange er nicht abgeschlossen ist, startet das Dashboard den Bot nicht. Die Kachel zeigt den Fortschritt, z.B. `🧭 Einrichtung 2/6`, und ein Klick öffnet den Assistenten.

Er arbeitet die Schritte **der Reihe nach** ab. Ein Schritt lässt sich erst ausführen, wenn alle Pflichtschritte davor erledigt sind. Automatische Aktionen laufen nur, wenn der Nutzer sie selbst anklickt.

```yaml
setup:
  intro: "Der Assistent richtet alles ein, was Mein Spiel braucht."
  steps:
    - id: emulator
      title: Android-Emulator (MuMu Player) installieren
      description: "Lade den **MuMu Player** herunter und installiere ihn.\n\nDas Dashboard erkennt die Installation automatisch."
      command: "{python}"
      check: ["{shared}/setup_helfer.py", "mumu"]
      open: "https://www.mumuplayer.com/"
      open_label: MuMu-Seite öffnen
      poll_s: 5
```

### Felder eines Schritts

| Feld | Bedeutung |
|---|---|
| `id`, `title`, `description` | Kennung, Überschrift, Text (Absätze mit `\n\n`, `**fett**`, Links werden klickbar) |
| `kind` | `auto` (Dashboard erledigt es per Knopfdruck), `manual` (Nutzer tut etwas und bestätigt) oder `input` (Nutzer gibt einen Wert ein) |
| `command` | Programm für check/run/screenshot. Standard ist der Start-Befehl des Bots, meist `"{python}"` |
| `check` | Prüfbefehl: Exitcode 0 heißt erledigt, die letzte Ausgabezeile erscheint als Meldung |
| `run`, `run_label` | Aktion per Knopf, z.B. Emulator starten oder Play Store öffnen |
| `open`, `open_label` | Link oder URI (`https://…`, `steam://…`), wird im Standardprogramm geöffnet |
| `screenshot` | Befehl, der ein Bild nach `{out}` schreibt. Es wird alle 2 s als Live-Bild gezeigt, z.B. der Play-Store-Login im Emulator |
| `field` | bei `input`: `{ key, label, placeholder, type }`. Der Wert wird in die Einstellungen aller Accounts geschrieben |
| `confirm_label` | Beschriftung des Bestätigen-Knopfs bei `manual` |
| `optional` | Schritt darf übersprungen werden |
| `poll_s`, `timeout_s` | Prüfabstand bzw. maximale Laufzeit in Sekunden |

### Platzhalter

| Platzhalter | wird zu |
|---|---|
| `{python}` | Python der Bot-`.venv` (sonst `python`) |
| `{shared}` | `shared/python` des Dashboards, dort liegt `setup_helfer.py` |
| `{setting:schlüssel}` | aktueller Einstellungswert, z.B. `{setting:emulator.instanz}` |
| `{out}` | Zieldatei für `screenshot` |

### Fertige Prüfbefehle: `setup_helfer.py`

Du brauchst keinen eigenen Prüfcode. Alle Befehle sind zweisprachig und laufen nur mit der Python-Standardbibliothek.

| Befehl | prüft / macht |
|---|---|
| `file <pfad>` · `command <name>` · `python-paket <modul>` | Datei, Programm oder Python-Modul vorhanden? |
| `einstellung <schlüssel>` | Einstellung gesetzt? |
| `steam` · `steam-app <appid>` | Steam bzw. Steam-Spiel installiert? |
| `mumu` · `mumu-instanz <nr>` · `mumu-laeuft <nr>` | MuMu installiert? Instanz vorhanden? Android läuft? |
| `mumu-start <nr>` | Instanz starten und warten, bis Android bereit ist |
| `google-konto <nr>` | Google-Konto im Emulator angemeldet? |
| `app <nr> <paket>` · `play-store <nr> <paket>` · `app-start <nr> <paket>` | App installiert? Play-Store-Seite öffnen? App starten? |
| `bild <nr> <datei.png>` | Bildschirmfoto der Instanz (für `screenshot`) |

Der Generator bringt fertige Assistenten für `android` und `steam` mit, siehe `templates/bot-vorlage/setup/`. Der Android-Ablauf ist:

1. Emulator installieren
2. Instanz wählen
3. Emulator starten
4. Im Play Store anmelden (mit Live-Bild, Hinweis „Konto erstellen“)
5. Spiel installieren
6. Spielkonto einrichten

Wer hängt, klickt **❓ KI fragen**. Der lokale Watchdog kennt den Stand des Assistenten und erklärt den nächsten Schritt.

## Zweisprachigkeit

Die Oberfläche schaltet mit DE / EN um. Texte des Bots (Manifest, Einstellungen, Assistent) schreibst du auf Deutsch. Die englischen Fassungen kommen nach `obsidian/i18n/en.json`, als Paare `"Deutscher Text": "English text"`, bei Beschreibungen der komplette Text inklusive `\n\n` und `**`. Der Generator legt die Übersetzungen der Assistenten-Schritte schon an.

## Veröffentlichen

- Ein Bot ist ein eigenes Repository mit `Install.bat`. Fehlt beim Nutzer das Dashboard, lädt der Installer es aus dem GitHub-Repository in `package.json → bcc.repo`, im Installer `$DashboardRepo`.
- `.venv/`, `__pycache__/` und persönliche Daten gehören nicht ins Repository. Die vom Generator erzeugte `.gitignore` deckt das Wichtigste ab.
