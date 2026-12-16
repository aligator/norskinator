/**
 * Backup files: everything the app stores for the learner as one JSON document,
 * to keep or to move to another browser.
 *
 * A file is input from outside, so it is checked strictly before anything is
 * written. The progress itself goes through `parseState`, which also migrates
 * older versions; `docs/stored-data.md` describes the format and its rules.
 */
import { isEnumValue } from './enums.ts';
import { currentStreak, dayKey } from './gamification.ts';
import { SpeciesId, spendableXp } from './species.ts';
import { CardPhase } from './srs.ts';
import {
  SEEN_BADGES_KEY,
  SESSION_STORAGE_KEY,
  SHOP_TOUR_DONE_KEY,
  STATE_VERSION,
  STORAGE_KEY,
  TOUR_DONE_KEY,
  migrate,
  parseState,
  type PersistedState,
  type StorageLike,
} from './storage.ts';

export const BACKUP_FORMAT = 'norskinator-backup';

/** Version of the envelope; the progress inside carries `STATE_VERSION`. */
export const BACKUP_VERSION = 1;

/** Far above what a browser lets the app store, so only foreign files reach it. */
export const MAX_BACKUP_BYTES = 10 * 1024 * 1024;

export enum BackupError {
  TooLarge = 'too-large',
  Unreadable = 'unreadable',
  NotABackup = 'not-a-backup',
  Malformed = 'malformed',
  /** The file comes from a newer version of the app. */
  Newer = 'newer',
  /** This browser holds data of a newer version, which must not be replaced. */
  NewerStored = 'newer-stored',
  WriteFailed = 'write-failed',
}

export interface BackupData {
  readonly state: PersistedState;
  readonly seenBadges: readonly string[];
  readonly tourDone: boolean;
  readonly shopTourDone: boolean;
}

export interface Backup {
  readonly format: typeof BACKUP_FORMAT;
  readonly formatVersion: number;
  readonly stateVersion: number;
  /** For humans reading the file; nothing depends on it. */
  readonly appVersion: string;
  /** ISO 8601 */
  readonly exportedAt: string;
  readonly data: BackupData;
}

export type ParsedBackup =
  | { readonly ok: true; readonly data: BackupData; readonly exportedAt: number }
  | { readonly ok: false; readonly error: BackupError };

/** What the learner sees to tell two sets of data apart. */
export interface BackupSummary {
  readonly exercises: number;
  readonly answers: number;
  readonly money: number;
  readonly streakDays: number;
  readonly lastActiveDay: string | null;
}

function readStored(storage: StorageLike, key: string): string | null {
  try {
    return storage.getItem(key);
  } catch {
    return null;
  }
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((entry) => typeof entry === 'string');
}

function readSeenBadges(storage: StorageLike): string[] {
  try {
    const parsed: unknown = JSON.parse(readStored(storage, SEEN_BADGES_KEY) ?? '[]');

    return isStringArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function createBackup(state: PersistedState, storage: StorageLike, appVersion: string, now: number): Backup {
  return {
    format: BACKUP_FORMAT,
    formatVersion: BACKUP_VERSION,
    stateVersion: STATE_VERSION,
    appVersion,
    exportedAt: new Date(now).toISOString(),
    data: {
      state,
      seenBadges: readSeenBadges(storage),
      tourDone: readStored(storage, TOUR_DONE_KEY) === '1',
      shopTourDone: readStored(storage, SHOP_TOUR_DONE_KEY) === '1',
    },
  };
}

export function backupFileName(now: number): string {
  return `norskinator-backup-${dayKey(now)}.json`;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isVersion(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1;
}

function isNewerThan(value: unknown, known: number): boolean {
  return typeof value === 'number' && value > known;
}

function failed(error: BackupError): ParsedBackup {
  return { ok: false, error };
}

/** The fields of `Progress` that hold a local day. */
const DAY_FIELDS = ['lastActiveDay', 'lastSessionDay', 'goalReachedDay', 'limitsDay'] as const;

/** Absent and null mean "never"; anything else has to be a date the app can read. */
function isDay(value: unknown): boolean {
  if (value === undefined || value === null) {
    return true;
  }

  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value));
}

/**
 * `parseState` repairs what it can and drops or resets the rest. For a file
 * that would silently lose progress, so every card, phase and species has to
 * survive it. An unknown species was added by a newer build without a version
 * bump. `raw` is already migrated, so it is in the current shape.
 */
function lossOf(raw: Record<string, unknown>, parsed: PersistedState): BackupError | null {
  const cards = Object.values(raw['cards'] as Record<string, unknown>);

  if (Object.keys(parsed.cards).length !== cards.length) {
    return BackupError.Malformed;
  }

  if (!cards.every((card) => isObject(card) && isEnumValue(CardPhase, card['phase']))) {
    return BackupError.Malformed;
  }

  const garden = raw['garden'];

  if (garden === undefined) {
    return null;
  }

  if (!isObject(garden) || !Array.isArray(garden['unlocked']) || !isObject(garden['species'])) {
    return BackupError.Malformed;
  }

  const species = [...garden['unlocked'], ...Object.values(garden['species'])];

  return species.every((id) => isEnumValue(SpeciesId, id)) ? null : BackupError.Newer;
}

export function parseBackup(text: string): ParsedBackup {
  if (text.length > MAX_BACKUP_BYTES) {
    return failed(BackupError.TooLarge);
  }

  let file: unknown;

  try {
    file = JSON.parse(text);
  } catch {
    return failed(BackupError.Unreadable);
  }

  if (!isObject(file) || file['format'] !== BACKUP_FORMAT) {
    return failed(BackupError.NotABackup);
  }

  if (isNewerThan(file['formatVersion'], BACKUP_VERSION)) {
    return failed(BackupError.Newer);
  }

  const data = file['data'];
  const state = isObject(data) ? data['state'] : undefined;

  // Before any check of the shape, which a newer version may have changed.
  if (
    isNewerThan(file['stateVersion'], STATE_VERSION) ||
    (isObject(state) && isNewerThan(state['version'], STATE_VERSION))
  ) {
    return failed(BackupError.Newer);
  }

  const exportedAt = typeof file['exportedAt'] === 'string' ? Date.parse(file['exportedAt']) : Number.NaN;

  if (!isVersion(file['formatVersion']) || !isVersion(file['stateVersion']) || Number.isNaN(exportedAt)) {
    return failed(BackupError.Malformed);
  }

  if (!isObject(data) || !isObject(state) || state['version'] !== file['stateVersion']) {
    return failed(BackupError.Malformed);
  }

  const progress = state['progress'];

  if (!isObject(progress) || !Number.isFinite(progress['xp']) || !isObject(state['cards']) || !isObject(state['settings'])) {
    return failed(BackupError.Malformed);
  }

  if (!DAY_FIELDS.every((field) => isDay(progress[field]))) {
    return failed(BackupError.Malformed);
  }

  const seenBadges = data['seenBadges'];
  const tourDone = data['tourDone'];
  const shopTourDone = data['shopTourDone'];

  if (!isStringArray(seenBadges) || typeof tourDone !== 'boolean' || typeof shopTourDone !== 'boolean') {
    return failed(BackupError.Malformed);
  }

  let parsed: PersistedState;
  let loss: BackupError | null;

  try {
    parsed = parseState(JSON.stringify(state));
    loss = lossOf(migrate(state, file['stateVersion']), parsed);
  } catch {
    return failed(BackupError.Malformed);
  }

  if (loss !== null) {
    return failed(loss);
  }

  return { ok: true, exportedAt, data: { state: parsed, seenBadges, tourDone, shopTourDone } };
}

/** A null value means the key is removed. */
type Entry = readonly [key: string, value: string | null];

function writeEntry(storage: StorageLike, [key, value]: Entry): void {
  if (value === null) {
    storage.removeItem(key);
  } else {
    storage.setItem(key, value);
  }
}

/**
 * Replaces the stored data with a backup, all of it or nothing. localStorage
 * has no transactions, so the previous values are put back when a write fails.
 * The progress goes last: a tab closed halfway leaves the old progress intact.
 */
export function writeBackup(data: BackupData, storage: StorageLike): boolean {
  const entries: readonly Entry[] = [
    // The running session belongs to the replaced cards.
    [SESSION_STORAGE_KEY, null],
    [SEEN_BADGES_KEY, data.seenBadges.length === 0 ? null : JSON.stringify(data.seenBadges)],
    [TOUR_DONE_KEY, data.tourDone ? '1' : null],
    [SHOP_TOUR_DONE_KEY, data.shopTourDone ? '1' : null],
    [STORAGE_KEY, JSON.stringify(data.state)],
  ];
  const previous: Entry[] = [];

  try {
    for (const entry of entries) {
      previous.push([entry[0], storage.getItem(entry[0])]);
      writeEntry(storage, entry);
    }
  } catch {
    for (const entry of previous.reverse()) {
      try {
        writeEntry(storage, entry);
      } catch {
        // The key whose write failed still holds its old value.
      }
    }

    return false;
  }

  return true;
}

export function summarize(state: Pick<PersistedState, 'cards' | 'progress' | 'garden'>, now: number): BackupSummary {
  return {
    exercises: Object.keys(state.cards).length,
    answers: state.progress.totalAnswers,
    money: spendableXp(state.progress.xp, state.garden),
    streakDays: currentStreak(state.progress, now),
    lastActiveDay: state.progress.lastActiveDay,
  };
}
