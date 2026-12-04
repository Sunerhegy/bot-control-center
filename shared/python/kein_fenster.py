"""kein_fenster – unter Windows öffnet kein Bot-Unterprozess mehr ein CMD-Fenster.

Der Launcher des Control Centers startet die Bots losgelöst (ohne eigene Konsole). Jedes Konsolenprogramm, das
ein Bot dann startet (adb, MuMuManager, ffmpeg, Hilfsskripte, Bibliotheken), bekäme sonst ein eigenes sichtbares
Fenster. Darum bekommt jeder subprocess.Popen ohne eigene Fenster-Flags CREATE_NO_WINDOW.

So früh wie möglich importieren (vor allen anderen Imports, die Prozesse starten):
    import kein_fenster  # noqa: F401
"""
from __future__ import annotations

import subprocess
import sys

if sys.platform == "win32" and not getattr(subprocess.Popen, "_kein_fenster", False):
    _NOWIN = getattr(subprocess, "CREATE_NO_WINDOW", 0x08000000)
    _EIGENE = (getattr(subprocess, "DETACHED_PROCESS", 0x8) | getattr(subprocess, "CREATE_NEW_CONSOLE", 0x10)
               | _NOWIN)
    _orig_init = subprocess.Popen.__init__

    def _init(self, *args, **kwargs):
        flags = kwargs.get("creationflags", 0) or 0
        if not flags & _EIGENE:                       # wer selbst Fenster-Flags setzt, behält sie
            kwargs["creationflags"] = flags | _NOWIN
        _orig_init(self, *args, **kwargs)

    subprocess.Popen.__init__ = _init
    subprocess.Popen._kein_fenster = True
