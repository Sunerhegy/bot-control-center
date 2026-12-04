"""Emulator-Adapter – NUR INTERFACE (Python-Gegenstück zu shared/src/emulator/adapter.ts).

Die Bots (Python) implementieren diese Klasse für MuMu, z.B. über
MuMuManager.exe (info / control ... app launch) und adb (screencap, input tap/swipe).
Das Dashboard steuert den Emulator nie selbst.
"""
from __future__ import annotations

from abc import ABC, abstractmethod
from dataclasses import dataclass, field


@dataclass
class EmulatorInstance:
    id: str
    running: bool
    name: str | None = None
    adb_serial: str | None = None
    android_version: str | None = None
    users: list[dict] = field(default_factory=list)      # [{"id": 10, "name": "...", "running": True}]
    displays: list[dict] = field(default_factory=list)   # [{"id": 2, "width": 2160, "height": 3840}]


class EmulatorAdapter(ABC):
    id: str = "base"

    @abstractmethod
    def is_installed(self) -> dict: """{"installed": bool, "path": str | None, "version": str | None} – nie installieren."""

    @abstractmethod
    def list_instances(self) -> list[EmulatorInstance]: ...

    @abstractmethod
    def start_instance(self, instance_id: str) -> None: ...

    @abstractmethod
    def stop_instance(self, instance_id: str) -> None: ...

    @abstractmethod
    def restart_instance(self, instance_id: str) -> None: ...

    @abstractmethod
    def launch_app(self, instance_id: str, package: str, user: int | None = None, activity: str | None = None) -> None: ...

    @abstractmethod
    def stop_app(self, instance_id: str, package: str, user: int | None = None) -> None: ...

    @abstractmethod
    def is_app_running(self, instance_id: str, package: str, user: int | None = None) -> bool: ...

    @abstractmethod
    def screenshot(self, instance_id: str, display: int | None = None, fmt: str = "png", max_width: int | None = None) -> bytes: ...

    @abstractmethod
    def tap(self, instance_id: str, x: int, y: int, display: int | None = None, hold_ms: int = 0) -> None: ...

    @abstractmethod
    def swipe(self, instance_id: str, x1: int, y1: int, x2: int, y2: int, duration_ms: int, display: int | None = None) -> None: ...

    @abstractmethod
    def text(self, instance_id: str, value: str) -> None: ...

    @abstractmethod
    def key(self, instance_id: str, keycode: str | int) -> None: ...

    @abstractmethod
    def adb(self, instance_id: str, args: list[str]) -> tuple[int, str, str]: ...
