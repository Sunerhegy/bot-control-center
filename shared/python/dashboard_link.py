"""dashboard_link – Anbindung eines Python-Bots an das Bot Control Center.

EINE Datei, nur Standardbibliothek + PyYAML (pip install pyyaml). Kopieren oder per sys.path einbinden.
Spricht WebSocket-Protokoll v1 (docs/WS-PROTOKOLL.md) mit Hub (/ws/bot) und Watchdog und fällt automatisch
auf reine Dateien zurück (state/<acc>.json, logs/<acc>_<datum>.md), wenn das Dashboard nicht läuft.

    from dashboard_link import DashboardLink

    link = DashboardLink.from_argv()          # --game --account --profile (oder DASHBOARD_* aus dem Launcher)
    link.start()                              # verbindet, Heartbeats, Befehle
    cfg = link.values                         # fertige Einstellungen (Schema-Defaults + Preset/Custom)
    while not link.stop_requested:
        if not link.wait_if_paused(): break
        task = link.next_force_task()         # z.B. "request_troops" aus manifest.force_tasks
        link.update(status="running", loop_node_id="ladder", activity="Ladder-Match",
                    metrics={"trophies": 3420}, progress={"matches_played": 12})
        link.log("info", "match_won", "Sieg 3:1, +30 Pokale", mode="ladder")
        link.screenshot(jpeg_bytes)           # Live-Bild (wird gedrosselt)
        antwort = link.ask("Unbekanntes Popup – was tun?", ["Schließen", "Überspringen"])
    link.finish("Vom User gestoppt")
"""
from __future__ import annotations

import base64
import json
import os
import queue
import re
import socket
import struct
import sys
import threading
import time
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable
from urllib.parse import urlparse

import yaml

PROTOCOL_VERSION = 1
SCHEMA_VERSION = 1


# ====================================================================== Hilfen
def iso_now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def deep_merge(base: dict, over: dict | None) -> dict:
    out = dict(base)
    for k, v in (over or {}).items():
        b = out.get(k)
        out[k] = deep_merge(b, v) if isinstance(v, dict) and isinstance(b, dict) else v
    return out


def get_path(values: Any, key: str, default: Any = None) -> Any:
    cur = values
    for part in key.split("."):
        if not isinstance(cur, dict) or part not in cur:
            return default
        cur = cur[part]
    return cur


def _set_path(values: dict, key: str, v: Any) -> None:
    parts = key.split(".")
    cur = values
    for p in parts[:-1]:
        if not isinstance(cur.get(p), dict):
            cur[p] = {}
        cur = cur[p]
    cur[parts[-1]] = v


def defaults_from_schema(schema: dict | None) -> dict:
    out = deep_merge({}, (schema or {}).get("defaults") or {})
    for sec in (schema or {}).get("sections") or []:
        for f in sec.get("fields") or []:
            if "default" in f and get_path(out, f["key"]) is None:
                _set_path(out, f["key"], f["default"])
    return out


class _Yaml12Loader(yaml.SafeLoader):
    """Liest wie das Dashboard (YAML 1.2): '23:30' bleibt Text (PyYAML: 1410), on/off/yes/no bleiben Text."""


_DROP = {"tag:yaml.org,2002:bool", "tag:yaml.org,2002:int", "tag:yaml.org,2002:float"}
_Yaml12Loader.yaml_implicit_resolvers = {k: [r for r in v if r[0] not in _DROP]
                                         for k, v in yaml.SafeLoader.yaml_implicit_resolvers.items()}
_Yaml12Loader.add_implicit_resolver("tag:yaml.org,2002:bool", re.compile(r"^(?:true|True|TRUE|false|False|FALSE)$"), list("tTfF"))
_Yaml12Loader.add_implicit_resolver("tag:yaml.org,2002:int", re.compile(r"^(?:[-+]?(?:0|[1-9][0-9]*)|0x[0-9a-fA-F]+)$"), list("-+0123456789"))
_Yaml12Loader.add_implicit_resolver(
    "tag:yaml.org,2002:float",
    re.compile(r"^(?:[-+]?(?:\.[0-9]+|[0-9]+\.[0-9]*)(?:[eE][-+]?[0-9]+)?|[-+]?[0-9]+[eE][-+]?[0-9]+|[-+]?\.(?:inf|Inf|INF)|\.(?:nan|NaN|NAN))$"),
    list("-+0123456789."))


def load_yaml(text: str) -> Any:
    return yaml.load(text, Loader=_Yaml12Loader)


def _read_yaml(p: Path) -> dict | None:
    try:
        return load_yaml(p.read_text(encoding="utf-8")) or {}
    except FileNotFoundError:
        return None


def _read_frontmatter(p: Path) -> dict | None:
    try:
        txt = p.read_text(encoding="utf-8")
    except FileNotFoundError:
        return None
    if not txt.startswith("---"):
        return {}
    end = txt.find("\n---", 3)
    return (load_yaml(txt[3:end]) or {}) if end > 0 else {}


def _write_atomic(p: Path, text: str) -> None:
    p.parent.mkdir(parents=True, exist_ok=True)
    tmp = p.with_name(f".{p.name}.{os.getpid()}.tmp")
    tmp.write_text(text, encoding="utf-8")
    for _ in range(5):
        try:
            os.replace(tmp, p)
            return
        except PermissionError:          # Windows: Datei kurz von Obsidian/Hub geöffnet
            time.sleep(0.05)
    os.replace(tmp, p)


def _clean(s: Any) -> str:
    return (str(s) if s is not None else "").replace("|", "/").replace("\r", " ").replace("\n", " ").strip() or "-"


# ====================================================================== Mini-WebSocket-Client (RFC 6455, nur ws://)
class _WS:
    def __init__(self, url: str, timeout: float = 5.0):
        u = urlparse(url)
        host, port, path = u.hostname or "127.0.0.1", u.port or 80, (u.path or "/") + (f"?{u.query}" if u.query else "")
        self.sock = socket.create_connection((host, port), timeout=timeout)
        key = base64.b64encode(os.urandom(16)).decode()
        self.sock.sendall((f"GET {path} HTTP/1.1\r\nHost: {host}:{port}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n"
                           f"Sec-WebSocket-Key: {key}\r\nSec-WebSocket-Version: 13\r\n\r\n").encode())
        head = b""
        while b"\r\n\r\n" not in head:
            chunk = self.sock.recv(1024)
            if not chunk:
                raise ConnectionError("Handshake abgebrochen")
            head += chunk
        if b" 101 " not in head.split(b"\r\n", 1)[0]:
            raise ConnectionError(head.split(b"\r\n", 1)[0].decode(errors="replace"))
        self._buf = head.split(b"\r\n\r\n", 1)[1]
        self.sock.settimeout(None)
        self.lock = threading.Lock()

    def _frame(self, opcode: int, data: bytes) -> None:
        n = len(data)
        head = bytearray([0x80 | opcode])
        if n < 126:
            head.append(0x80 | n)
        elif n < 65536:
            head.append(0x80 | 126); head += struct.pack(">H", n)
        else:
            head.append(0x80 | 127); head += struct.pack(">Q", n)
        mask = os.urandom(4)
        head += mask
        if n:
            m = (mask * (n // 4 + 1))[:n]
            data = (int.from_bytes(data, "big") ^ int.from_bytes(m, "big")).to_bytes(n, "big")
        with self.lock:
            self.sock.sendall(bytes(head) + data)

    def send(self, text: str) -> None:
        self._frame(0x1, text.encode("utf-8"))

    def _exact(self, n: int) -> bytes:
        while len(self._buf) < n:
            chunk = self.sock.recv(65536)
            if not chunk:
                raise ConnectionError("Verbindung geschlossen")
            self._buf += chunk
        out, self._buf = self._buf[:n], self._buf[n:]
        return out

    def recv(self) -> str:
        parts: list[bytes] = []
        while True:
            b1, b2 = self._exact(2)
            op, n = b1 & 0x0F, b2 & 0x7F
            if n == 126:
                n = struct.unpack(">H", self._exact(2))[0]
            elif n == 127:
                n = struct.unpack(">Q", self._exact(8))[0]
            mask = self._exact(4) if b2 & 0x80 else None
            data = self._exact(n)
            if mask:
                data = bytes(b ^ mask[i % 4] for i, b in enumerate(data))
            if op == 0x8:
                raise ConnectionError("Server hat geschlossen")
            if op == 0x9:
                self._frame(0xA, data); continue
            if op == 0xA:
                continue
            parts.append(data)
            if b1 & 0x80:
                return b"".join(parts).decode("utf-8", errors="replace")

    def close(self) -> None:
        try:
            self._frame(0x8, b"")
        except OSError:
            pass
        try:
            self.sock.close()
        except OSError:
            pass


# ====================================================================== DashboardLink
class DashboardLink:
    def __init__(self, game: str, account: str, profile: str = "custom", bot_version: str = "0.0.0",
                 config_path: str | None = None):
        self.game, self.account, self.profile, self.bot_version = game, account, profile or "custom", bot_version
        cfg_file = Path(config_path or os.environ.get("DASHBOARD_CONFIG") or Path.home() / ".bot-control-center" / "config.json")
        self.config: dict = json.loads(cfg_file.read_text(encoding="utf-8-sig"))
        self.root = Path(self.config["obsidian_vault"]) / self.config.get("vault_root_folder", "Bots")
        self.dir = self.root / game
        self.manifest: dict = _read_yaml(self.dir / "manifest.yaml") or {}
        if not self.manifest:
            raise SystemExit(f"Spiel '{game}' fehlt: {self.dir / 'manifest.yaml'}")
        self.account_meta: dict = _read_frontmatter(self.dir / "accounts" / f"{account}.md") or {}
        if not self.account_meta:
            raise SystemExit(f"Account '{account}' fehlt: {self.dir / 'accounts' / f'{account}.md'}")
        self.hub_url = f"ws://127.0.0.1:{self.config.get('hub', {}).get('port', 4790)}/ws/bot"
        self.watchdog_url = self.config.get("watchdog_url", "ws://127.0.0.1:4791")
        self.heartbeat_s = float(self.manifest.get("bot", {}).get("heartbeat_interval_s", 10))
        self.screenshot_min_interval_s = 2.0

        self.values: dict = {}
        self.mode_loop: dict | None = None
        self.reload_settings()

        self.state: dict = {
            "schema_version": SCHEMA_VERSION, "game": game, "account": account, "status": "starting",
            "activity": "Startet …", "loop_node_id": None, "profile": self.profile, "pid": os.getpid(),
            "started_at": iso_now(), "updated_at": iso_now(), "heartbeat_at": iso_now(),
            "progress": {}, "metrics": {}, "last_error": None, "question": None, "screenshot": None,
            "bot_version": bot_version,
        }
        self._hub: _WS | None = None
        self._wd: _WS | None = None
        self._stop = threading.Event()
        self._closing = False
        self._resume = threading.Event(); self._resume.set()
        self._status_before_pause = "running"
        self._forced: "queue.Queue[str]" = queue.Queue()
        self._answers: dict[str, str] = {}
        self._answer_cv = threading.Condition()
        self._last_shot = 0.0
        self._last_shot_url: str | None = None
        self.restart_requested = False
        self.on_command: Callable[[str, dict], None] | None = None     # eigene Reaktion zusätzlich
        self.on_db_diff: Callable[[str, list, list], None] | None = None
        self.on_settings_reloaded: Callable[[dict], None] | None = None

    # ------------------------------------------------------------------ Aufruf
    @classmethod
    def from_argv(cls, argv: list[str] | None = None, bot_version: str = "0.0.0") -> "DashboardLink":
        import argparse
        ap = argparse.ArgumentParser()
        ap.add_argument("--game", default=os.environ.get("DASHBOARD_GAME"))
        ap.add_argument("--account", default=os.environ.get("DASHBOARD_ACCOUNT"))
        ap.add_argument("--profile", default=os.environ.get("DASHBOARD_PROFILE", "custom"))
        ap.add_argument("--config", default=os.environ.get("DASHBOARD_CONFIG"))
        a, _ = ap.parse_known_args(argv)
        if not a.game or not a.account:
            raise SystemExit("--game und --account fehlen (oder DASHBOARD_GAME/DASHBOARD_ACCOUNT)")
        return cls(a.game, a.account, a.profile, bot_version, a.config)

    # ------------------------------------------------------------------ Einstellungen
    def reload_settings(self) -> dict:
        """Schema-Defaults + (Preset bei Profil != custom | settings/<acc>.yaml bei custom)."""
        schema = _read_yaml(self.dir / self.manifest.get("settings_schema", "settings-schema.yaml")) or {}
        defaults = defaults_from_schema(schema)
        settings = _read_yaml(self.dir / "settings" / f"{self.account}.yaml") or {}
        first = (self.manifest.get("presets") or ["just_play"])[0]
        preset = _read_yaml(self.root / "presets" / f"{self.game}_{self.profile}.yaml") if self.profile != "custom" else None
        if preset is None and self.profile != "custom":
            self._log_local("warn", "settings", f"Preset '{self.profile}' fehlt – nutze settings/{self.account}.yaml")
        self.values = deep_merge(defaults, (preset or {}).get("values") or settings.get("values") or {})
        fallback = _read_yaml(self.root / "presets" / f"{self.game}_{first}.yaml") or {}
        self.mode_loop = ((preset or {}).get("mode_loop") or settings.get("mode_loop") or fallback.get("mode_loop")
                          or (schema.get("defaults") or {}).get("mode_loop"))
        return self.values

    def get(self, key: str, default: Any = None) -> Any:
        """Einstellung per Punkt-Pfad, z.B. link.get('daily_event.enabled')."""
        return get_path(self.values, key, default)

    # ------------------------------------------------------------------ Verbindungen
    def start(self) -> "DashboardLink":
        threading.Thread(target=self._conn_loop, args=("hub",), daemon=True).start()
        threading.Thread(target=self._conn_loop, args=("wd",), daemon=True).start()
        threading.Thread(target=self._heartbeat_loop, daemon=True).start()
        self._write_state_file()
        time.sleep(0.5)
        return self

    @property
    def connected(self) -> bool:
        return self._hub is not None

    def _hello(self) -> str:
        return self._env("hello", {"role": "bot", "game": self.game, "account": self.account, "bot_version": self.bot_version,
                                   "protocol_version": PROTOCOL_VERSION, "pid": os.getpid(),
                                   "schemas": {"settings": [1], "state": [1], "preset": [1], "data": [1]}})

    def _env(self, t: str, payload: dict) -> str:
        return json.dumps({"v": PROTOCOL_VERSION, "type": t, "ts": iso_now(), "id": uuid.uuid4().hex[:12],
                           "source": {"kind": "bot", "game": self.game, "account": self.account}, "payload": payload},
                          ensure_ascii=False)

    def _conn_loop(self, which: str) -> None:
        url = self.hub_url if which == "hub" else self.watchdog_url
        while not self._closing:
            try:
                ws = _WS(url)
                ws.send(self._hello())
                setattr(self, "_hub" if which == "hub" else "_wd", ws)
                if which == "hub":
                    ws.send(self._env("state_update", self.state))
                while True:
                    self._on_message(ws.recv())
            except (OSError, ConnectionError, ValueError):
                pass
            if which == "hub":
                self._hub = None
            else:
                self._wd = None
            time.sleep(3)

    def _send(self, which: str, t: str, payload: dict) -> bool:
        ws = self._hub if which == "hub" else self._wd
        if ws is None:
            return False
        try:
            ws.send(self._env(t, payload))
            return True
        except OSError:
            ws.close()
            return False

    def _heartbeat_loop(self) -> None:
        while not self._closing:
            time.sleep(self.heartbeat_s)
            if self._closing:
                break
            self.state["heartbeat_at"] = iso_now()
            self._send("wd", "heartbeat", {"game": self.game, "account": self.account, "status": self.state["status"],
                                           "loop_node_id": self.state.get("loop_node_id"), "progress": self.state.get("progress")})
            if not self._send("hub", "state_update", {"heartbeat_at": self.state["heartbeat_at"]}):
                self._write_state_file()

    # ------------------------------------------------------------------ Eingehend
    def _on_message(self, raw: str) -> None:
        try:
            e = json.loads(raw)
        except ValueError:
            return
        t, p = e.get("type"), e.get("payload") or {}
        if t == "command":
            self._on_command(p)
        elif t == "answer":
            with self._answer_cv:
                self._answers[str(p.get("question_id"))] = str(p.get("answer"))
                self._answer_cv.notify_all()
        elif t == "db_diff" and self.on_db_diff:
            self.on_db_diff(p.get("source", ""), p.get("missing_in_db") or [], p.get("missing_in_game") or [])

    def _on_command(self, c: dict) -> None:
        a = c.get("action")
        self.log("info", "command", f"Befehl: {a}{' (' + c['task'] + ')' if c.get('task') else ''}"
                                    f"{' von ' + c['requested_by'] if c.get('requested_by') else ''}")
        if a == "stop":
            self._stop.set(); self._resume.set()
            self.update(activity="Stoppt …")
            with self._answer_cv:
                self._answer_cv.notify_all()
        elif a == "pause":
            if self._resume.is_set():
                self._status_before_pause = self.state["status"] if self.state["status"] != "paused" else "running"
            self._resume.clear()
            self.update(status="paused", activity="Pausiert")
        elif a == "resume":
            self._resume.set()
            self.update(status=self._status_before_pause, activity="Weiter")
        elif a == "force_task" and c.get("task"):
            self._forced.put(str(c["task"]))
            self._resume.set()
        elif a == "reload_settings":
            self.reload_settings()
            self.log("info", "settings", "Einstellungen neu geladen")
            if self.on_settings_reloaded:
                self.on_settings_reloaded(self.values)
        elif a == "restart":
            self.restart_requested = True
        elif a == "start" and c.get("profile") and c["profile"] != self.profile:
            self.profile = c["profile"]; self.reload_settings()
        if self.on_command:
            try:
                self.on_command(a, c)
            except Exception as ex:   # noqa: BLE001 – Fehler im Bot-Handler darf den Link nicht töten
                self.log("error", "command", f"Fehler im Befehls-Handler: {ex}")

    # ------------------------------------------------------------------ Steuerung im Bot-Loop
    @property
    def stop_requested(self) -> bool:
        return self._stop.is_set()

    @property
    def paused(self) -> bool:
        return not self._resume.is_set()

    def wait_if_paused(self) -> bool:
        """Blockiert solange pausiert. False = Stopp angefordert → Loop verlassen."""
        while not self._resume.wait(0.5):
            if self._stop.is_set():
                return False
        return not self._stop.is_set()

    def sleep(self, seconds: float) -> bool:
        """Schlafen, das auf Stopp sofort reagiert. False = Stopp angefordert."""
        return not self._stop.wait(seconds)

    def next_force_task(self) -> str | None:
        try:
            return self._forced.get_nowait()
        except queue.Empty:
            return None

    # ------------------------------------------------------------------ Ausgehend
    def update(self, **patch: Any) -> None:
        """Zustand melden. metrics/progress werden gemerged, alles andere überschrieben."""
        for k in ("metrics", "progress"):
            if k in patch and isinstance(patch[k], dict):
                patch[k] = {**(self.state.get(k) or {}), **patch[k]}
        self.state.update(patch)
        self.state["updated_at"] = iso_now()
        if not self._send("hub", "state_update", self.state):
            self._write_state_file()

    def _write_state_file(self) -> None:
        _write_atomic(self.dir / "state" / f"{self.account}.json", json.dumps(self.state, ensure_ascii=False, indent=2))

    def log(self, level: str, action: str, message: str, mode: str | None = None, node: str | None = None) -> None:
        """level: debug|info|warn|error. Geht live ins Dashboard und in logs/<acc>_<datum>.md."""
        e = {"game": self.game, "account": self.account, "ts": iso_now(), "level": level, "action": action,
             "mode": mode, "node_id": node or self.state.get("loop_node_id"), "message": message}
        print(f"[{level}] {action}: {message}", flush=True)
        if not self._send("hub", "log_event", e):
            self._log_local(level, action, message, mode, e["node_id"])

    def _log_local(self, level: str, action: str, message: str, mode: str | None = None, node: str | None = None) -> None:
        now = datetime.now()
        date = now.strftime("%Y-%m-%d")
        f = self.dir / "logs" / f"{self.account}_{date}.md"
        if not f.exists():
            f.parent.mkdir(parents=True, exist_ok=True)
            f.write_text(f"---\nschema_version: 1\ngame: {self.game}\naccount: {self.account}\ndate: {date}\n---\n\n"
                         f"# Log {self.account} – {date}\n\nFormat: `- Zeit | Level | Aktion | Modus | Loop-Node | Nachricht`\n\n",
                         encoding="utf-8")
        with f.open("a", encoding="utf-8") as fh:
            fh.write(f"- {now:%H:%M:%S} | {level} | {_clean(action)} | {_clean(mode)} | {_clean(node)} | {_clean(message)}\n")

    @staticmethod
    def _data_url(image: bytes | str | Path) -> str:
        if isinstance(image, (str, Path)) and not str(image).startswith("data:"):
            image = Path(image).read_bytes()
        if isinstance(image, str):
            return image
        mime = "image/png" if image[:4] == b"\x89PNG" else "image/jpeg"
        return f"data:{mime};base64,{base64.b64encode(image).decode()}"

    def screenshot(self, image: bytes | str | Path, force: bool = False) -> None:
        """Live-Bild (JPEG/PNG-Bytes, Dateipfad oder data-URL). Gedrosselt auf screenshot_min_interval_s.
        Tipp: vorher auf ~540 px Breite / JPEG-Qualität 60 verkleinern."""
        now = time.monotonic()
        if not force and now - self._last_shot < self.screenshot_min_interval_s:
            return
        self._last_shot = now
        self._last_shot_url = self._data_url(image)
        self._send("hub", "screenshot", {"game": self.game, "account": self.account, "data_url": self._last_shot_url})

    def save_screenshot(self, image: bytes | str | Path, tag: str = "shot") -> str:
        """Bild als Beweis in logs/screenshots/ ablegen, liefert den Pfad relativ zum Spielordner."""
        url = self._data_url(image)
        head, b64 = url.split(",", 1)
        ext = "png" if "png" in head else "jpg"
        rel = f"logs/screenshots/{self.account}_{datetime.now():%Y-%m-%d_%H-%M-%S}_{tag}.{ext}"
        (self.dir / rel).parent.mkdir(parents=True, exist_ok=True)
        (self.dir / rel).write_bytes(base64.b64decode(b64))
        return rel

    def error(self, message: str, recoverable: bool = True, image: bytes | str | Path | None = None) -> None:
        shot = self.save_screenshot(image, "error") if image is not None else None
        self.update(status="error" if not recoverable else self.state["status"],
                    last_error={"at": iso_now(), "message": message, **({"screenshot": shot} if shot else {})})
        p = {"game": self.game, "account": self.account, "message": message, "recoverable": recoverable,
             **({"screenshot": shot} if shot else {})}
        self._send("hub", "error", p)
        self._send("wd", "error", p)
        self.log("error", "error", message)

    def ask(self, text: str, options: list[str] | None = None, image: bytes | str | Path | None = None,
            context: list[str] | None = None, timeout_s: float | None = None,
            done=None, done_every_s: float = 4.0, done_answer: str = "auto") -> str | None:
        """Frage an User/Watchdog. Blockiert bis zur Antwort. None = Stopp oder Timeout.
        done: optionale Funktion; liefert sie True (z.B. Dialog ist weg), endet die Frage ohne Antwort -> done_answer."""
        q = {"id": f"q-{uuid.uuid4().hex[:8]}", "text": text, "options": options or []}
        shot = self.save_screenshot(image, "question") if image is not None else None
        before, before_activity = self.state["status"], self.state.get("activity")
        self.update(status="question", question=q, activity=f"Wartet auf Antwort: {text}")
        p = {"game": self.game, "account": self.account, **q, "context": context or [], **({"screenshot": shot} if shot else {})}
        self._send("hub", "question", p)
        self._send("wd", "question", p)
        self.log("warn", "question", text)
        deadline = time.monotonic() + timeout_s if timeout_s else None
        ans, next_check = None, time.monotonic() + done_every_s
        while True:
            with self._answer_cv:
                if q["id"] not in self._answers and not self._stop.is_set():
                    self._answer_cv.wait(1.0)
                if q["id"] in self._answers or self._stop.is_set():
                    ans = self._answers.pop(q["id"], None)
                    break
            if deadline and time.monotonic() > deadline:
                break
            if done is not None and time.monotonic() >= next_check:
                try:
                    if done():
                        ans = done_answer
                        break
                except Exception:
                    pass
                next_check = time.monotonic() + done_every_s
        self.update(status=before if before != "question" else "running", question=None, activity=before_activity)
        if ans is not None:
            self.log("info", "answer", f"Antwort: {ans}")
        return ans

    def session_report(self, seen: dict[str, list[str]], game_version: str | None = None) -> None:
        """Was im Spiel gesehen wurde (z.B. {'cards': [...]}) → Watchdog prüft gegen data/*.md (DB-Drift)."""
        self._send("wd", "session_report", {"game": self.game, "account": self.account,
                                            "game_version": game_version, "seen": seen})

    def append_data_rows(self, source: str, rows: list[dict]) -> int:
        """Neue Zeilen an die Tabelle in data/<source>.md hängen (nur unbekannte IDs). Liefert Anzahl."""
        rel = (self.manifest.get("data_sources") or {}).get(source)
        if not rel:
            return 0
        f = self.dir / rel
        lines = f.read_text(encoding="utf-8").splitlines()
        fm = _read_frontmatter(f) or {}
        id_col = fm.get("id_column", "id")
        tbl = [i for i, l in enumerate(lines) if l.strip().startswith("|")]
        if len(tbl) < 2:
            return 0
        cols = [c.strip() for c in lines[tbl[0]].strip().strip("|").split("|")]
        known = {l.strip().strip("|").split("|")[cols.index(id_col)].strip() for l in (lines[i] for i in tbl[2:])} if id_col in cols else set()
        new = [r for r in rows if str(r.get(id_col)) not in known]
        ins = [("| " + " | ".join(_clean(r.get(c, "")) for c in cols) + " |") for r in new]
        lines[tbl[-1] + 1:tbl[-1] + 1] = ins
        if new:
            _write_atomic(f, "\n".join(lines) + "\n")
        return len(new)

    def restart_self(self, reason: str = "") -> None:
        """Prozess mit gleichen Argumenten neu starten (für command 'restart')."""
        import subprocess
        self.log("warn", "restart", f"Neustart: {reason}")
        flags = getattr(subprocess, "DETACHED_PROCESS", 0) | getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0)
        child = subprocess.Popen([sys.executable, *sys.argv], creationflags=flags, close_fds=True)
        self.update(status="starting", activity="Neustart …", pid=child.pid)
        self._closing = True
        time.sleep(0.3)
        os._exit(0)

    def finish(self, reason: str = "Beendet", status: str = "stopped") -> None:
        """Am Ende IMMER aufrufen (auch in finally): meldet stopped und schließt die Verbindungen."""
        self.update(status=status, activity=reason, loop_node_id=None, pid=None, question=None)
        self.log("info", "stop", reason)
        self._write_state_file()
        self._closing = True
        time.sleep(0.3)
        for ws in (self._hub, self._wd):
            if ws:
                ws.close()


if __name__ == "__main__":   # Selbsttest:  python dashboard_link.py --game demo-game --account demo-1
    link = DashboardLink.from_argv(bot_version="link-selftest").start()
    print("Hub verbunden:", link.connected, "| Werte:", list(link.values)[:6], "| Loop:", (link.mode_loop or {}).get("start"))
    link.update(status="running", activity="dashboard_link Selbsttest", loop_node_id=(link.mode_loop or {}).get("start"))
    link.log("info", "selftest", "Hallo vom Python-Link")
    for i in range(3):
        if not link.sleep(1):
            break
        link.update(progress={"matches_played": i + 1})
    link.finish("Selbsttest fertig")
