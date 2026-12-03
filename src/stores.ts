// Default storage: the visitor token is sealed with Electron safeStorage (OS
// keychain / DPAPI / libsecret) in a per-assistant file; opener caps are a small
// JSON file. Neither is ever logged. Without OS encryption the token is kept in
// memory only (never written as plain text).
import { app, safeStorage } from "electron";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { KeyValueStore, TokenStore } from "./features-types.js";

const SLUG = /^[a-z0-9][a-z0-9-]{0,62}$/;

function folder(dir?: string): string {
  const base = join(dir ?? app.getPath("userData"), "busymate");
  mkdirSync(base, { recursive: true, mode: 0o700 });
  return base;
}

/** Visitor token in `<userData>/busymate/visitor-<slug>.bin`, sealed by safeStorage. */
export function createSafeStorageTokenStore(dir?: string): TokenStore {
  const memory = new Map<string, string>();
  const file = (slug: string) => (SLUG.test(slug) ? join(folder(dir), `visitor-${slug}.bin`) : null);
  const sealed = () => {
    try {
      return safeStorage.isEncryptionAvailable();
    } catch {
      return false;
    }
  };
  return {
    get(slug) {
      const cached = memory.get(slug);
      if (cached) return cached;
      const path = file(slug);
      if (!path || !sealed()) return null;
      try {
        const value = safeStorage.decryptString(readFileSync(path));
        memory.set(slug, value);
        return value;
      } catch {
        return null;
      }
    },
    set(slug, token) {
      memory.set(slug, token);
      const path = file(slug);
      if (!path || !sealed()) return;
      try {
        writeFileSync(path, safeStorage.encryptString(token), { mode: 0o600 });
      } catch {
        /* keep the in-memory copy */
      }
    },
    clear(slug) {
      memory.delete(slug);
      const path = file(slug);
      if (path) rmSync(path, { force: true });
    },
  };
}

/** Caps and the first-seen mark in `<userData>/busymate/state.json`. */
export function createFileStore(dir?: string): KeyValueStore {
  let data: Record<string, string> | null = null;
  const path = () => join(folder(dir), "state.json");
  const load = () => {
    if (data) return data;
    try {
      const parsed = JSON.parse(readFileSync(path(), "utf8")) as unknown;
      data = parsed && typeof parsed === "object" ? (parsed as Record<string, string>) : {};
    } catch {
      data = {};
    }
    return data;
  };
  const save = () => {
    try {
      writeFileSync(path(), JSON.stringify(data), { mode: 0o600 });
    } catch {
      /* caps then live for this launch only */
    }
  };
  return {
    get: (key) => load()[key] ?? null,
    set(key, value) {
      load()[key] = value;
      save();
    },
    delete(key) {
      delete load()[key];
      save();
    },
  };
}

export function createMemoryTokenStore(): TokenStore {
  const memory = new Map<string, string>();
  return { get: (s) => memory.get(s) ?? null, set: (s, t) => void memory.set(s, t), clear: (s) => void memory.delete(s) };
}

export function createMemoryStore(): KeyValueStore {
  const memory = new Map<string, string>();
  return { get: (k) => memory.get(k) ?? null, set: (k, v) => void memory.set(k, v), delete: (k) => void memory.delete(k) };
}
