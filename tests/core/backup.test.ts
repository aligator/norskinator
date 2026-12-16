import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  BACKUP_FORMAT,
  BACKUP_VERSION,
  BackupError,
  MAX_BACKUP_BYTES,
  parseBackup,
  writeBackup,
  type BackupData,
} from '../../src/core/backup.ts';
import { INITIAL_PROGRESS } from '../../src/core/gamification.ts';
import { SpeciesId } from '../../src/core/species.ts';
import { CardPhase } from '../../src/core/srs.ts';
import { Store } from '../../src/core/store.ts';
import {
  INITIAL_STATE,
  SEEN_BADGES_KEY,
  SESSION_STORAGE_KEY,
  SHOP_TOUR_DONE_KEY,
  STATE_VERSION,
  STORAGE_KEY,
  ThemePreference,
  TOUR_DONE_KEY,
  parseState,
  type StorageLike,
} from '../../src/core/storage.ts';
import { DataKind, ExerciseKind, type ClozeItem, type Deck } from '../../src/core/types.ts';

const NOW = Date.parse('2026-01-15T10:00:00Z');
const ALL_KEYS = [STORAGE_KEY, SESSION_STORAGE_KEY, SEEN_BADGES_KEY, TOUR_DONE_KEY, SHOP_TOUR_DONE_KEY];

function item(id: string): ClozeItem {
  return {
    dataKind: DataKind.Cloze,
    id,
    deckId: 'test',
    prompt: 'Jeg bor ___ Norge.',
    solution: 'Jeg bor i Norge.',
    answer: 'i',
    distractors: ['på', 'til', 'av'],
    level: 1,
    tags: ['i'],
  };
}

const DECK: Deck = {
  id: 'test',
  title: 'Test',
  shortTitle: 'Test',
  description: '',
  icon: '🧪',
  tagLabel: 'Tag',
  sources: [{ dataKind: DataKind.Cloze, tasks: [ExerciseKind.MultipleChoice], load: async () => [item('a'), item('b')] }],
};

function fakeStorage(entries = new Map<string, string>()): StorageLike {
  return {
    getItem: (key) => entries.get(key) ?? null,
    setItem: (key, value) => {
      entries.set(key, value);
    },
    removeItem: (key) => {
      entries.delete(key);
    },
  };
}

function contentsOf(storage: StorageLike): (string | null)[] {
  return ALL_KEYS.map((key) => storage.getItem(key));
}

async function openStore(storage: StorageLike): Promise<Store> {
  const store = new Store({ decks: [DECK], storage, now: () => NOW, random: () => 0 });

  await store.init();

  return store;
}

/** A learner with an answered card, changed settings and every UI mark set. */
async function usedStorage(): Promise<StorageLike> {
  const storage = fakeStorage();
  const store = await openStore(storage);

  store.updateSettings({ theme: ThemePreference.Dark, newPerDay: 3 });
  store.setDailyGoal(35);
  store.startSession();
  store.answer('i');
  store.flush();

  storage.setItem(SEEN_BADGES_KEY, JSON.stringify(['first']));
  storage.setItem(TOUR_DONE_KEY, '1');
  storage.setItem(SHOP_TOUR_DONE_KEY, '1');

  return storage;
}

async function exportFrom(storage: StorageLike): Promise<string> {
  const store = await openStore(storage);

  return JSON.stringify(store.exportBackup('test'));
}

function dataOf(text: string): BackupData {
  const parsed = parseBackup(text);

  if (!parsed.ok) {
    throw new Error(`rejected: ${parsed.error}`);
  }

  return parsed.data;
}

function errorOf(text: string): BackupError | null {
  const parsed = parseBackup(text);

  return parsed.ok ? null : parsed.error;
}

/** A backup document with parts replaced, to damage it in one place. */
function envelope(changes: Record<string, unknown> = {}, state: Record<string, unknown> = {}): string {
  return JSON.stringify({
    format: BACKUP_FORMAT,
    formatVersion: BACKUP_VERSION,
    stateVersion: STATE_VERSION,
    exportedAt: '2026-01-15T10:00:00.000Z',
    data: { state: { ...INITIAL_STATE, ...state }, seenBadges: [], tourDone: false, shopTourDone: false },
    ...changes,
  });
}

/** As a version 1 build would have written it: SM-2 cards and a per-session limit. */
const V1_BACKUP = envelope(
  { stateVersion: 1 },
  {
    version: 1,
    progress: { ...INITIAL_PROGRESS, xp: 77 },
    settings: { newPerSession: 7 },
    cards: {
      old: {
        deckId: 'test',
        phase: 'review',
        ease: 2.8,
        intervalDays: 40,
        due: 1_000,
        reps: 9,
        lapses: 1,
        lastReviewed: 500,
      },
    },
  },
);

afterEach(() => {
  vi.useRealTimers();
});

describe('backup round trip', () => {
  it('restores identical data into an empty browser', async () => {
    const source = await usedStorage();
    const text = await exportFrom(source);
    const target = fakeStorage();
    const store = await openStore(target);

    expect(store.importBackup(dataOf(text))).toBeNull();

    expect(parseState(target.getItem(STORAGE_KEY))).toEqual(parseState(source.getItem(STORAGE_KEY)));
    expect(target.getItem(SEEN_BADGES_KEY)).toBe(source.getItem(SEEN_BADGES_KEY));
    expect(target.getItem(TOUR_DONE_KEY)).toBe('1');
    expect(target.getItem(SHOP_TOUR_DONE_KEY)).toBe('1');
    expect((await openStore(target)).state.cards).toEqual((await openStore(source)).state.cards);
  });

  it('includes an answer that is not written to storage yet', async () => {
    const store = await openStore(fakeStorage());

    store.startSession();
    store.answer('i');

    expect(Object.keys(store.exportBackup('test')!.data.state.cards)).toHaveLength(1);
  });

  it('replaces the data: what the file does not have is removed', async () => {
    const storage = await usedStorage();
    const store = await openStore(storage);

    expect(store.importBackup(dataOf(envelope()))).toBeNull();

    expect(store.state.cards).toEqual({});
    expect(storage.getItem(SEEN_BADGES_KEY)).toBeNull();
    expect(storage.getItem(TOUR_DONE_KEY)).toBeNull();
    expect(storage.getItem(SHOP_TOUR_DONE_KEY)).toBeNull();
  });

  it('lets no pending write, running session or later flush bring the old data back', async () => {
    vi.useFakeTimers();

    const storage = fakeStorage();
    const store = await openStore(storage);

    store.startSession();
    store.answer('i');
    expect(store.importBackup(dataOf(V1_BACKUP))).toBeNull();
    store.next();
    store.flush();
    vi.runAllTimers();

    expect(store.state.session).toBeNull();
    expect(storage.getItem(SESSION_STORAGE_KEY)).toBeNull();
    expect(Object.keys(parseState(storage.getItem(STORAGE_KEY)).cards)).toEqual(['old']);
    expect(Object.keys(store.state.cards)).toEqual(['old']);
  });
});

describe('older and newer versions', () => {
  it('migrates a version 1 backup', async () => {
    const storage = fakeStorage();
    const store = await openStore(storage);

    expect(store.importBackup(dataOf(V1_BACKUP))).toBeNull();

    expect(store.state.cards['old']).toMatchObject({ phase: CardPhase.Review, stability: 40, difficulty: 1 });
    expect(store.state.settings.newPerDay).toBe(7);
    expect(store.state.progress.xp).toBe(77);
    expect(JSON.parse(storage.getItem(STORAGE_KEY)!)).toMatchObject({ version: STATE_VERSION });
  });

  it.each([
    ['envelope', envelope({ formatVersion: BACKUP_VERSION + 1, data: 'reshaped' })],
    ['state version', envelope({ stateVersion: STATE_VERSION + 1 }, { version: STATE_VERSION + 1, cards: 'reshaped' })],
    ['state alone', envelope({}, { version: STATE_VERSION + 1 })],
    ['species', envelope({}, { garden: { unlocked: ['baobab'], spentXp: 0, species: {} } })],
  ])('rejects a newer %s', (_name, text) => {
    expect(errorOf(text)).toBe(BackupError.Newer);
  });

  it('neither imports over nor exports the data of a newer build', async () => {
    const storage = fakeStorage();
    const store = await openStore(storage);

    // Another tab, already updated, writes while this one is open.
    storage.setItem(STORAGE_KEY, JSON.stringify({ version: STATE_VERSION + 1 }));
    const before = contentsOf(storage);

    expect(store.exportBackup('test')).toBeNull();
    expect(store.importBackup(dataOf(envelope()))).toBe(BackupError.NewerStored);
    expect(contentsOf(storage)).toEqual(before);
  });
});

describe('files that are rejected', () => {
  const card = { deckId: 'test', phase: 'review' };

  it.each([
    ['text', 'hei', BackupError.Unreadable],
    ['a truncated file', envelope().slice(0, 40), BackupError.Unreadable],
    ['an oversized file', ' '.repeat(MAX_BACKUP_BYTES + 1), BackupError.TooLarge],
    ['other JSON', '{"cards":{}}', BackupError.NotABackup],
    ['a list', '[]', BackupError.NotABackup],
    ['the bare stored state', JSON.stringify(INITIAL_STATE), BackupError.NotABackup],
    ['no version', envelope({ formatVersion: undefined }), BackupError.Malformed],
    ['no export time', envelope({ exportedAt: 'i går' }), BackupError.Malformed],
    ['no data', envelope({ data: null }), BackupError.Malformed],
    ['versions that differ', envelope({ stateVersion: 1 }), BackupError.Malformed],
    ['no progress', envelope({}, { progress: undefined }), BackupError.Malformed],
    ['empty progress', envelope({}, { progress: {} }), BackupError.Malformed],
    ['cards as a list', envelope({}, { cards: [] }), BackupError.Malformed],
    ['one broken card', envelope({}, { cards: { good: card, broken: {} } }), BackupError.Malformed],
    ['an unknown card phase', envelope({}, { cards: { odd: { ...card, phase: 'mastered' } } }), BackupError.Malformed],
    ['a day that is no date', envelope({}, { progress: { xp: 1, lastActiveDay: 'i går' } }), BackupError.Malformed],
    ['a broken garden', envelope({}, { garden: { unlocked: SpeciesId.Apple } }), BackupError.Malformed],
  ])('%s', (_name, text, error) => {
    expect(errorOf(text)).toBe(error);
  });

  it('accepts the document those are damaged from', () => {
    expect(errorOf(envelope({}, { cards: { good: card } }))).toBeNull();
  });
});

describe('a failed import', () => {
  it.each(ALL_KEYS.filter((key) => key !== SESSION_STORAGE_KEY))('changes nothing when writing %s fails', async (failing) => {
    const storage = await usedStorage();

    storage.setItem(SESSION_STORAGE_KEY, 'running');
    const before = contentsOf(storage);
    let failed = false;

    // The quota runs out once; putting the old value back works again.
    const full: StorageLike = {
      getItem: (key) => storage.getItem(key),
      removeItem: (key) => storage.removeItem(key),
      setItem: (key, value) => {
        if (key === failing && !failed) {
          failed = true;

          throw new Error('quota');
        }

        storage.setItem(key, value);
      },
    };
    const data = { ...dataOf(envelope()), seenBadges: ['other'], tourDone: true, shopTourDone: true };

    expect(writeBackup(data, full)).toBe(false);
    expect(failed).toBe(true);
    expect(contentsOf(storage)).toEqual(before);
  });

  it('is reported by the store, which keeps its state', async () => {
    const storage = await usedStorage();
    let full = false;
    const store = await openStore({
      ...storage,
      setItem: (key, value) => {
        if (full) {
          throw new Error('quota');
        }

        storage.setItem(key, value);
      },
    });
    const cards = store.state.cards;
    const before = storage.getItem(STORAGE_KEY);

    full = true;

    expect(store.importBackup(dataOf(envelope()))).toBe(BackupError.WriteFailed);
    expect(store.state.cards).toBe(cards);
    expect(storage.getItem(STORAGE_KEY)).toBe(before);
  });
});
