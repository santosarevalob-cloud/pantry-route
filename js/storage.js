import { APP_VERSION, DATA_VERSION } from './version.js';
import { getLocalDateString } from './dates.js';
import {
  BRING_TIMINGS,
  DEFAULT_LOW_LEVEL,
  DEFAULT_TARGET_COUNT,
  createInitialData,
  createLocation,
} from './seed-data.js';

const DB_NAME = 'PantryRouteDB';
const DB_VERSION = 1;
const STORE_NAME = 'appState';
const PRIMARY_KEY = 'primary';
const SAFETY_KEY = 'restoreSafetyCopy';

const LS_PRIMARY_KEY = 'pantry_route_primary_v1';
const LS_SAFETY_KEY = 'pantry_route_restore_safety_v1';

const VALID_TIMINGS = new Set(BRING_TIMINGS.map((t) => t.id));
const VALID_CART_VALUES = new Set(['yes', 'no', 'unsure']);

function deepClone(obj) {
  return JSON.parse(JSON.stringify(obj));
}

/**
 * Upgrades and cleans saved data from any older DATA_VERSION to the current format.
 * Future changes to the data shape should add a step here (e.g. if (version < 2) { ... }).
 * @param {any} raw
 */
export function migrateData(raw) {
  if (!raw || typeof raw !== 'object') {
    return createInitialData();
  }

  const input = deepClone(raw);
  const version = Number.isFinite(Number(input.dataVersion)) ? Number(input.dataVersion) : 1;

  // Example future migration hook:
  // if (version < 2) { ...upgrade fields from v1 to v2... }
  void version;

  const base = createInitialData();

  const expiringSoonDays = Number.isFinite(Number(input.settings?.expiringSoonDays))
    ? Math.max(0, Math.floor(Number(input.settings.expiringSoonDays)))
    : base.settings.expiringSoonDays;

  const categories = Array.isArray(input.categories)
    ? input.categories
        .filter((c) => c && typeof c.id === 'string' && typeof c.name === 'string')
        .map((c) => ({
          id: c.id,
          name: c.name.trim() || 'Category',
          requiresEspresso: Boolean(c.requiresEspresso),
        }))
    : base.categories;

  const items = Array.isArray(input.items)
    ? input.items
        .filter((it) => it && typeof it.id === 'string' && typeof it.name === 'string')
        .map((it) => ({
          id: it.id,
          name: it.name.trim() || 'Item',
          categoryId: typeof it.categoryId === 'string' ? it.categoryId : (categories[0]?.id || 'cat-supplies'),
          unit: typeof it.unit === 'string' ? it.unit.trim() : 'units',
          tracksExpiration: Boolean(it.tracksExpiration),
          bringTiming: VALID_TIMINGS.has(it.bringTiming) ? it.bringTiming : 'midday',
          defaultTarget: Number.isFinite(Number(it.defaultTarget))
            ? Math.max(0, Math.floor(Number(it.defaultTarget)))
            : DEFAULT_TARGET_COUNT,
          defaultLowAt: Number.isFinite(Number(it.defaultLowAt))
            ? Math.max(0, Math.floor(Number(it.defaultLowAt)))
            : DEFAULT_LOW_LEVEL,
          isExample: Boolean(it.isExample),
        }))
    : base.items;

  const locations = Array.isArray(input.locations)
    ? input.locations
        .filter((loc) => loc && typeof loc.id === 'string' && typeof loc.name === 'string')
        .map((loc) => {
          const fresh = createLocation({
            id: loc.id,
            name: loc.name.trim() || 'Floor',
            kind: loc.kind === 'storage' ? 'storage' : 'floor',
            active: loc.active !== undefined ? Boolean(loc.active) : true,
            inactiveNote: typeof loc.inactiveNote === 'string' ? loc.inactiveNote : '',
            needsCart: VALID_CART_VALUES.has(loc.needsCart) ? loc.needsCart : 'unsure',
            hasEspresso: loc.hasEspresso !== undefined ? Boolean(loc.hasEspresso) : true,
            espressoBrand: typeof loc.espressoBrand === 'string' ? loc.espressoBrand : '',
            machineName: typeof loc.machineName === 'string' ? loc.machineName : '',
          });

          fresh.notes = typeof loc.notes === 'string' ? loc.notes : '';
          fresh.notesUpdatedAt = typeof loc.notesUpdatedAt === 'string' ? loc.notesUpdatedAt : null;
          fresh.lastCheckedAt = typeof loc.lastCheckedAt === 'string' ? loc.lastCheckedAt : null;
          fresh.disabledItemIds = Array.isArray(loc.disabledItemIds)
            ? loc.disabledItemIds.filter((id) => typeof id === 'string')
            : [];

          if (loc.inventory && typeof loc.inventory === 'object') {
            for (const [itemId, entry] of Object.entries(loc.inventory)) {
              if (!entry || typeof entry !== 'object') continue;
              let count = null;
              if (entry.count !== null && entry.count !== undefined && entry.count !== '') {
                const parsed = Math.floor(Number(entry.count));
                if (Number.isFinite(parsed) && parsed >= 0) count = parsed;
              }
              const target = Number.isFinite(Number(entry.target))
                ? Math.max(0, Math.floor(Number(entry.target)))
                : DEFAULT_TARGET_COUNT;
              const lowAt = Number.isFinite(Number(entry.lowAt))
                ? Math.max(0, Math.floor(Number(entry.lowAt)))
                : DEFAULT_LOW_LEVEL;
              fresh.inventory[itemId] = { count, target, lowAt };
            }
          }

          if (Array.isArray(loc.expirations)) {
            fresh.expirations = loc.expirations
              .filter((e) => e && typeof e.id === 'string' && typeof e.itemId === 'string' && typeof e.date === 'string')
              .map((e) => ({
                id: e.id,
                itemId: e.itemId,
                date: e.date,
                qty: Number.isFinite(Number(e.qty)) && Number(e.qty) > 0 ? Math.floor(Number(e.qty)) : null,
                createdAt: typeof e.createdAt === 'string' ? e.createdAt : new Date().toISOString(),
              }))
              .sort((a, b) => a.date.localeCompare(b.date));
          }

          return fresh;
        })
    : base.locations;

  const cleaning = {};
  if (input.cleaning && typeof input.cleaning === 'object') {
    for (const [locId, entry] of Object.entries(input.cleaning)) {
      if (entry && typeof entry === 'object') {
        cleaning[locId] = { ...entry };
      }
    }
  }

  const bringPickedUp = {};
  if (input.bringPickedUp && typeof input.bringPickedUp === 'object') {
    for (const [key, val] of Object.entries(input.bringPickedUp)) {
      if (val) bringPickedUp[key] = true;
    }
  }

  const contacts = Array.isArray(input.contacts)
    ? input.contacts
        .filter((c) => c && typeof c.id === 'string' && typeof c.name === 'string')
        .map((c) => ({
          id: c.id,
          name: c.name.trim(),
          role: typeof c.role === 'string' ? c.role.trim() : '',
          phone: typeof c.phone === 'string' ? c.phone.trim() : '',
        }))
    : [];

  return {
    dataVersion: DATA_VERSION,
    createdAt: typeof input.createdAt === 'string' ? input.createdAt : base.createdAt,
    lastBackupAt: typeof input.lastBackupAt === 'string' ? input.lastBackupAt : null,
    settings: {
      expiringSoonDays,
      alwaysShowWeeklyClean: Boolean(input.settings?.alwaysShowWeeklyClean),
    },
    categories,
    items,
    locations,
    cleaning,
    bringPickedUp,
    contacts,
  };
}

function openDatabase() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Failed to open IndexedDB'));
  });
}

async function idbGet(key) {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const store = tx.objectStore(STORE_NAME);
    const req = store.get(key);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
    tx.oncomplete = () => db.close();
  });
}

async function idbSet(key, value) {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    const req = store.put(value, key);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
    tx.oncomplete = () => db.close();
  });
}

async function idbDelete(key) {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    const req = store.delete(key);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
    tx.oncomplete = () => db.close();
  });
}

function readLocalMirror(lsKey) {
  try {
    if (typeof localStorage === 'undefined') return undefined;
    const raw = localStorage.getItem(lsKey);
    if (!raw) return undefined;
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
}

function writeLocalMirror(lsKey, value) {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(lsKey, JSON.stringify(value));
  } catch {
    // Ignore quota / private browsing errors on fallback mirror.
  }
}

function deleteLocalMirror(lsKey) {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.removeItem(lsKey);
  } catch {
    // Ignore errors.
  }
}

/**
 * Loads saved data from IndexedDB (primary) or localStorage mirror,
 * initializing defaults on first run and migrating any older dataVersion.
 */
export async function loadAppState() {
  let raw;
  try {
    raw = await idbGet(PRIMARY_KEY);
  } catch {
    raw = undefined;
  }

  if (raw === undefined) {
    raw = readLocalMirror(LS_PRIMARY_KEY);
  }

  if (raw === undefined) {
    const initial = createInitialData();
    await saveAppState(initial);
    return initial;
  }

  const migrated = migrateData(raw);
  if (raw.dataVersion !== migrated.dataVersion) {
    await saveAppState(migrated);
  }
  return migrated;
}

/**
 * Saves the app state to both IndexedDB and the localStorage mirror.
 */
export async function saveAppState(data) {
  const clean = migrateData(data);
  writeLocalMirror(LS_PRIMARY_KEY, clean);
  try {
    await idbSet(PRIMARY_KEY, clean);
  } catch {
    // Fallback mirror already saved if IndexedDB is blocked.
  }
  return clean;
}

/**
 * Asks the browser (especially iOS Safari) not to clear offline storage automatically.
 */
export async function requestPersistentStorage() {
  if (typeof navigator === 'undefined' || !navigator.storage) {
    return { supported: false, persisted: false };
  }
  try {
    let persisted = false;
    if (typeof navigator.storage.persisted === 'function') {
      persisted = await navigator.storage.persisted();
    }
    if (!persisted && typeof navigator.storage.persist === 'function') {
      persisted = await navigator.storage.persist();
    }
    return { supported: true, persisted };
  } catch {
    return { supported: true, persisted: false };
  }
}

/**
 * Creates a single self-contained JSON backup payload.
 */
export function buildBackupPayload(data, now = new Date()) {
  return {
    app: 'Pantry Route',
    format: 'pantry-route-backup',
    appVersion: APP_VERSION,
    dataVersion: DATA_VERSION,
    exportedAt: now.toISOString(),
    data: migrateData(data),
  };
}

/**
 * Strictly checks that an uploaded file is a valid Pantry Route backup.
 * Returns { valid: true, data, summary, exportedAt, appVersion } or { valid: false, error }.
 */
export function validateBackupPayload(parsed) {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { valid: false, error: 'That file does not contain valid backup data.' };
  }

  const isTaggedBackup =
    parsed.format === 'pantry-route-backup' || parsed.app === 'Pantry Route';

  if (!isTaggedBackup || !parsed.data || typeof parsed.data !== 'object') {
    return {
      valid: false,
      error: 'This file is not a Pantry Route backup.',
    };
  }

  const d = parsed.data;
  if (
    !Array.isArray(d.locations) ||
    !Array.isArray(d.items) ||
    !Array.isArray(d.categories) ||
    !d.settings ||
    typeof d.settings !== 'object'
  ) {
    return {
      valid: false,
      error: 'This backup file is incomplete or damaged (missing floors, items, or settings).',
    };
  }

  const invalidLocation = d.locations.some(
    (loc) => !loc || typeof loc.id !== 'string' || typeof loc.name !== 'string'
  );
  const invalidItem = d.items.some(
    (it) => !it || typeof it.id !== 'string' || typeof it.name !== 'string'
  );
  const invalidCat = d.categories.some(
    (c) => !c || typeof c.id !== 'string' || typeof c.name !== 'string'
  );

  if (invalidLocation || invalidItem || invalidCat) {
    return {
      valid: false,
      error: 'Some floor or item entries in this backup file are corrupted.',
    };
  }

  const migrated = migrateData(d);
  return {
    valid: true,
    appVersion: typeof parsed.appVersion === 'string' ? parsed.appVersion : 'Unknown',
    exportedAt: typeof parsed.exportedAt === 'string' ? parsed.exportedAt : null,
    summary: {
      floorsCount: migrated.locations.length,
      itemsCount: migrated.items.length,
      contactsCount: migrated.contacts.length,
    },
    data: migrated,
  };
}

/**
 * Opens the iPhone Share Sheet ("Save to Files") for the backup JSON file,
 * falling back to a direct browser download if sharing files isn't supported.
 */
export async function shareOrDownloadBackup(data, now = new Date()) {
  const payload = buildBackupPayload(data, now);
  const jsonText = JSON.stringify(payload, null, 2);
  const filename = `pantry-route-backup-${getLocalDateString(now)}.json`;

  if (typeof File !== 'undefined' && typeof navigator !== 'undefined' && navigator.share) {
    try {
      const file = new File([jsonText], filename, { type: 'application/json' });
      if (!navigator.canShare || navigator.canShare({ files: [file] })) {
        await navigator.share({
          files: [file],
          title: 'Pantry Route Backup',
        });
        return { ok: true, method: 'share', filename };
      }
    } catch (err) {
      if (err && err.name === 'AbortError') {
        return { ok: false, cancelled: true, filename };
      }
      // Other errors (like unsupported file sharing on desktop) fall through to download.
    }
  }

  const blob = new Blob([jsonText], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  setTimeout(() => {
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  }, 500);

  return { ok: true, method: 'download', filename };
}

/**
 * Saves a temporary safety copy before Restore replaces current data.
 */
export async function saveRestoreSafetyCopy(currentData, now = new Date()) {
  const snapshot = {
    savedAt: now.toISOString(),
    data: migrateData(currentData),
  };
  writeLocalMirror(LS_SAFETY_KEY, snapshot);
  try {
    await idbSet(SAFETY_KEY, snapshot);
  } catch {
    // Mirror already stored.
  }
  return snapshot;
}

export async function loadRestoreSafetyCopy() {
  let snapshot;
  try {
    snapshot = await idbGet(SAFETY_KEY);
  } catch {
    snapshot = undefined;
  }
  if (snapshot === undefined) {
    snapshot = readLocalMirror(LS_SAFETY_KEY);
  }
  if (!snapshot || !snapshot.data) return null;
  return {
    savedAt: snapshot.savedAt,
    data: migrateData(snapshot.data),
  };
}

export async function clearRestoreSafetyCopy() {
  deleteLocalMirror(LS_SAFETY_KEY);
  try {
    await idbDelete(SAFETY_KEY);
  } catch {
    // Ignore errors.
  }
}
