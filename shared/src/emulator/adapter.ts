// MuMu-/Emulator-Adapter – NUR INTERFACE. Die Implementierung liefert der jeweilige Bot
// (die echten Bots sind in Python: siehe shared/python/emulator_adapter.py – gleiche Methoden).
// Das Dashboard selbst nutzt nur isInstalled()/Pfad-Prüfung, steuert den Emulator aber nie direkt.

export interface EmulatorInstance {
  id: string;                    // z.B. "0" (MuMu-Index)
  name?: string;
  running: boolean;
  adb_serial?: string;           // z.B. "127.0.0.1:16384"
  android_version?: string;
  users?: { id: number; name?: string; running?: boolean }[];   // Android-Profile (App-Kloner / multi-user)
  displays?: { id: number; width: number; height: number }[];
}

export interface ScreenshotOptions {
  display?: number;              // Android-Display-ID (z.B. pro Profil)
  format?: 'png' | 'jpg';
  quality?: number;
  max_width?: number;            // für den Live-Stream verkleinern
}

export interface Point { x: number; y: number }

export interface EmulatorAdapter {
  readonly id: string;           // "mumu"
  /** Installation prüfen (nie automatisch installieren). Liefert z.B. Pfad zu MuMuManager.exe. */
  isInstalled(): Promise<{ installed: boolean; path?: string; version?: string }>;
  listInstances(): Promise<EmulatorInstance[]>;
  startInstance(id: string): Promise<void>;
  stopInstance(id: string): Promise<void>;
  restartInstance(id: string): Promise<void>;

  /** App starten, optional in einem bestimmten Android-Profil (user). */
  launchApp(id: string, pkg: string, opts?: { user?: number; activity?: string }): Promise<void>;
  stopApp(id: string, pkg: string, opts?: { user?: number }): Promise<void>;
  isAppRunning(id: string, pkg: string, opts?: { user?: number }): Promise<boolean>;

  screenshot(id: string, opts?: ScreenshotOptions): Promise<Buffer>;
  tap(id: string, p: Point, opts?: { display?: number; hold_ms?: number }): Promise<void>;
  swipe(id: string, from: Point, to: Point, durationMs: number, opts?: { display?: number }): Promise<void>;
  text(id: string, value: string): Promise<void>;
  key(id: string, keycode: string | number): Promise<void>;
  adb(id: string, args: string[]): Promise<{ code: number; stdout: string; stderr: string }>;
}

/** Registry, damit weitere Emulatoren (LDPlayer, BlueStacks, echtes Handy) später einhängbar sind. */
const registry = new Map<string, () => EmulatorAdapter>();
export function registerEmulatorAdapter(id: string, factory: () => EmulatorAdapter): void { registry.set(id, factory); }
export function getEmulatorAdapter(id: string): EmulatorAdapter | null { return registry.get(id)?.() ?? null; }
