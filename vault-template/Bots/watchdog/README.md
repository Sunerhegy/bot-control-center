---
schema_version: 1
---

# Watchdog

- `logs/{datum}.md` – jede Meldung aller Stufen (L1–L4)
- `cases/{id}.md` – L4-Fälle, bei denen weder Bot noch Watchdog weiterkommen, mit Screenshot, letztem Log und Vorschlag. Status `open` → `resolved` (im Dashboard-Tab *Debug*).
- `rules.yaml` – Eskalation und bekannte Antworten auf Bot-Fragen

| Stufe | Bedeutung | Maßnahme |
| --- | --- | --- |
| L1 | Kleines Problem | Selbst erneut versuchen, nur Log |
| L2 | Bot hängt / antwortet nicht | Bot neu starten |
| L3 | Neustarts helfen nicht / Ziel nicht erreicht / DB-Abweichung | Meldung ins Dashboard (Push + Ton + roter Badge) |
| L4 | Weder Bot noch Watchdog kommen weiter | Fall im Debug-Tab, User muss eingreifen |
