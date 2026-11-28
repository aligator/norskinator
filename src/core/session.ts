/**
 * Builds and advances a practice session.
 *
 * Pure helpers: the store owns the mutable queue, these functions only decide
 * what to study and in which order.
 */
import type { DailyRoom } from './daily.ts';
import { CardPhase, dueCards, isDue, type CardState } from './srs.ts';
import type { ItemMeta } from './types.ts';

export const SESSION_SIZE = 20;

/** How many other items a failed exercise is pushed back by. */
const REQUEUE_GAP = 3;

/** Within a group, new material is sampled from this many of its easiest unseen items. */
const FRESH_WINDOW = 6;

export interface SessionOptions extends DailyRoom {
  readonly sessionSize?: number;
  /** Injectable for deterministic tests. */
  readonly random?: () => number;
}

interface Pools<Item> {
  readonly due: Item[];
  readonly fresh: Item[];
}

/**
 * Splits the items into what is due and what was never seen, soonest due
 * first. Cards still being learned always come; graduated cards only up to
 * `reviewsLeft`, and unseen items only up to `newLeft` (picked later).
 */
function splitPools<Item extends ItemMeta>(
  items: readonly Item[],
  cards: Readonly<Record<string, CardState>>,
  now: number,
  reviewsLeft: number,
): Pools<Item> {
  const byId = new Map(items.map((item) => [item.id, item]));
  const due: Item[] = [];
  let graduated = 0;

  for (const card of dueCards(Object.values(cards), now)) {
    const item = byId.get(card.exerciseId);

    // The item can be gone after a deck was disabled or data regenerated.
    if (item === undefined) {
      continue;
    }

    if (card.phase === CardPhase.Review) {
      if (graduated >= reviewsLeft) {
        continue;
      }

      graduated += 1;
    }

    due.push(item);
  }

  const fresh = items.filter((item) => cards[item.id] === undefined);

  return { due, fresh };
}

/**
 * Picks `count` items spread across the pool instead of taking the first ones,
 * so a session is not dominated by one preposition or one stretch of corpus.
 * Partial Fisher-Yates: terminates for any `random`, even a constant one.
 */
function sample<T>(items: readonly T[], count: number, random: () => number): T[] {
  const pool = [...items];
  const take = Math.min(count, pool.length);

  for (let index = 0; index < take; index += 1) {
    const offset = Math.floor(random() * (pool.length - index));
    const swapWith = Math.min(index + offset, pool.length - 1);
    const current = pool[index]!;

    pool[index] = pool[swapWith]!;
    pool[swapWith] = current;
  }

  return pool.slice(0, take);
}

interface DeckPool<Item> {
  readonly due: Item[];
  readonly fresh: Item[];
}

/** Splits both pools by deck, in the order the decks first appear among `items`. */
function poolsByDeck<Item extends ItemMeta>(items: readonly Item[], { due, fresh }: Pools<Item>): DeckPool<Item>[] {
  const pools = new Map<string, DeckPool<Item>>();

  for (const item of items) {
    if (!pools.has(item.deckId)) {
      pools.set(item.deckId, { due: [], fresh: [] });
    }
  }

  for (const item of due) {
    pools.get(item.deckId)?.due.push(item);
  }

  for (const item of fresh) {
    pools.get(item.deckId)?.fresh.push(item);
  }

  return [...pools.values()];
}

interface Quota {
  due: number;
  fresh: number;
}

/** Deals `slots` round-robin across decks, beginning at `start`; a deck that has run out passes its turn on. */
function deal(available: readonly number[], slots: number, start: number): number[] {
  const taken = available.map(() => 0);
  let remaining = slots;
  let deck = start;
  let idleTurns = 0;

  while (remaining > 0 && idleTurns < available.length) {
    if (taken[deck]! < available[deck]!) {
      taken[deck] = taken[deck]! + 1;
      remaining -= 1;
      idleTurns = 0;
    } else {
      idleTurns += 1;
    }

    deck = (deck + 1) % available.length;
  }

  return taken;
}

/**
 * Splits `slots` between reviews and new items in proportion to what is
 * available today, so neither starves the other: a backlog does not keep new
 * items out, and the day's new items do not crowd out reviews. Each kind is
 * then dealt round-robin across decks, so a deck with a large backlog cannot
 * crowd the others out of a session. `newBudget` is today's room for new items.
 */
function allocateSlots(
  pools: readonly DeckPool<unknown>[],
  slots: number,
  newBudget: number,
  start: number,
): Quota[] {
  const dueTotal = pools.reduce((sum, pool) => sum + pool.due.length, 0);
  const freshTotal = Math.min(
    Math.max(0, newBudget),
    pools.reduce((sum, pool) => sum + pool.fresh.length, 0),
  );
  const total = dueTotal + freshTotal;

  const freshShare = total === 0 ? 0 : Math.round((slots * freshTotal) / total);
  const dueSlots = Math.min(dueTotal, slots - Math.min(freshTotal, freshShare));
  const freshSlots = Math.min(freshTotal, slots - dueSlots);

  const due = deal(pools.map((pool) => pool.due.length), dueSlots, start);
  const fresh = deal(
    pools.map((pool) => pool.fresh.length),
    freshSlots,
    start,
  );

  return pools.map((_pool, index): Quota => ({ due: due[index]!, fresh: fresh[index]! }));
}

/**
 * The variant an item belongs to: its first tag (the preposition, the form
 * category, the word-order rule, the tense), per deck.
 */
function groupOf(item: ItemMeta): string {
  return `${item.deckId}:${item.tags[0] ?? ''}`;
}

/** How many items of each group the learner has already met. */
function seenByGroup(items: readonly ItemMeta[], cards: Readonly<Record<string, CardState>>): Map<string, number> {
  const seen = new Map<string, number>();

  for (const item of items) {
    if (cards[item.id] !== undefined) {
      seen.set(groupOf(item), (seen.get(groupOf(item)) ?? 0) + 1);
    }
  }

  return seen;
}

/**
 * Picks `count` unseen items, always from the group the learner has met least
 * (ties broken at random), so every variant is introduced soon instead of
 * after the common ones are exhausted. Inside the group the easiest items come
 * first, sampled from a small window so sessions still vary.
 */
function pickFresh<Item extends ItemMeta>(
  fresh: readonly Item[],
  seen: ReadonlyMap<string, number>,
  count: number,
  random: () => number,
): Item[] {
  const groups = new Map<string, Item[]>();

  // Shuffling before the (stable) level sort mixes a group's pools within a level.
  for (const item of sample(fresh, fresh.length, random).sort((left, right) => left.level - right.level)) {
    groups.set(groupOf(item), [...(groups.get(groupOf(item)) ?? []), item]);
  }

  const met = new Map(seen);
  const picked: Item[] = [];

  while (picked.length < count && groups.size > 0) {
    const least = Math.min(...[...groups.keys()].map((group) => met.get(group) ?? 0));
    const candidates = [...groups.keys()].filter((group) => (met.get(group) ?? 0) === least);
    const group = sample(candidates, 1, random)[0]!;

    const members = groups.get(group)!;
    const item = sample(members.slice(0, FRESH_WINDOW), 1, random)[0]!;

    picked.push(item);
    met.set(group, least + 1);

    const rest = members.filter((member) => member !== item);

    if (rest.length === 0) {
      groups.delete(group);
    } else {
      groups.set(group, rest);
    }
  }

  return picked;
}

/** Mixes new items into the review stream rather than appending them. */
function interleave<Item>(reviews: readonly Item[], fresh: readonly Item[], random: () => number): Item[] {
  const result = [...reviews];

  for (const item of fresh) {
    const position = result.length === 0 ? 0 : Math.floor(random() * (result.length + 1));

    result.splice(position, 0, item);
  }

  return result;
}

/** The learner's pace settings, as `Settings` stores them. */
export interface PaceSettings {
  readonly sessionSize: number;
}

export function sessionOptions(pace: PaceSettings, room: DailyRoom): Omit<SessionOptions, 'random'> {
  return { ...room, sessionSize: pace.sessionSize };
}

/** Picks the items of a session; the caller decides how each one is presented. */
export function buildSession<Item extends ItemMeta>(
  items: readonly Item[],
  cards: Readonly<Record<string, CardState>>,
  options: SessionOptions,
  now: number,
): Item[] {
  const random = options.random ?? Math.random;
  const size = options.sessionSize ?? SESSION_SIZE;

  const split = splitPools(items, cards, now, options.reviewsLeft);
  const pools = poolsByDeck(items, split);

  // A random first deck rotates which deck gets the remainder of an uneven split.
  const start = Math.min(Math.floor(random() * pools.length), Math.max(pools.length - 1, 0));
  const quotas = allocateSlots(pools, size, options.newLeft, start);

  const chosenReviews = new Set(pools.flatMap((pool, index) => pool.due.slice(0, quotas[index]!.due)));
  const reviewPart = split.due.filter((item) => chosenReviews.has(item));

  // Levels of different decks are not comparable, so difficulty is ranked within each group of a deck.
  const seen = seenByGroup(items, cards);
  const freshPart = pools.flatMap((pool, index) => pickFresh(pool.fresh, seen, quotas[index]!.fresh, random));

  return interleave(reviewPart, freshPart, random);
}

/**
 * A review session grows the garden. A practice session is the fallback when
 * nothing is due and today's limit of new items is used up: it changes no card and pays little.
 */
export enum SessionMode {
  Review = 'review',
  Practice = 'practice',
}

/**
 * Random items for a practice session. Known items only, so the learner never
 * meets a new item beyond today's limit; every item when nothing is known yet.
 */
export function buildPracticeSession<Item extends ItemMeta>(
  items: readonly Item[],
  cards: Readonly<Record<string, CardState>>,
  options: Pick<SessionOptions, 'sessionSize' | 'random'>,
): Item[] {
  const known = items.filter((item) => cards[item.id] !== undefined);
  const pool = known.length > 0 ? known : items;

  return sample(pool, options.sessionSize ?? SESSION_SIZE, options.random ?? Math.random);
}

/**
 * Free practice that tops up a scheduled session which is shorter than the
 * learner's session size: known items only (never a new one beyond today's
 * limit), none that the session already holds. Fewer come back when the decks
 * hold fewer known items than `count`.
 */
export function buildTopUp<Item extends ItemMeta>(
  items: readonly Item[],
  cards: Readonly<Record<string, CardState>>,
  taken: ReadonlySet<string>,
  count: number,
  random: () => number,
): Item[] {
  const candidates = items.filter((item) => cards[item.id] !== undefined && !taken.has(item.id));

  return sample(candidates, count, random);
}

/** The slice of a session that decides whether an answer is free practice. */
export interface PracticeScope {
  readonly mode: SessionMode;
  /** Items of a review session that are free practice: the top-up. */
  readonly practiceIds: readonly string[];
}

/** A practice answer changes no card, uses up no daily room and pays only the practice reward. */
export function isPractice(session: PracticeScope, exerciseId: string): boolean {
  return session.mode === SessionMode.Practice || session.practiceIds.includes(exerciseId);
}

/**
 * Re-inserts a failed exercise a few steps later in the same session. With
 * `before`, it never lands behind the first later item that matches, so a
 * missed scheduled item comes back ahead of the optional free practice.
 */
export function requeue<Item>(
  queue: readonly Item[],
  index: number,
  item: Item,
  before: (later: Item) => boolean = () => false,
): Item[] {
  const next = [...queue];
  const firstBlocked = next.findIndex((later, position) => position > index && before(later));
  const limit = firstBlocked === -1 ? next.length : firstBlocked;
  const position = Math.min(index + 1 + REQUEUE_GAP, limit);

  next.splice(position, 0, item);

  return next;
}

/** A failed exercise comes back this many times per session at most, so misses cannot grow the queue forever. */
export const MAX_REQUEUES_PER_EXERCISE = 1;

/** `requeuedIds` lists one entry per re-queue that already happened in the session. */
export function canRequeue(requeuedIds: readonly string[], exerciseId: string): boolean {
  const count = requeuedIds.filter((id) => id === exerciseId).length;

  return count < MAX_REQUEUES_PER_EXERCISE;
}

/**
 * Pass `exerciseIds` to skip cards whose exercise is gone (deck disabled or
 * data regenerated); `buildSession` never schedules those either.
 */
export function countDue(
  cards: Readonly<Record<string, CardState>>,
  now: number,
  exerciseIds?: ReadonlySet<string>,
): number {
  return Object.values(cards).filter(
    (card) => isDue(card, now) && (exerciseIds === undefined || exerciseIds.has(card.exerciseId)),
  ).length;
}

/** Shuffles options so the correct answer is not always in the same slot. */
export function shuffleOptions(
  options: readonly string[],
  random: () => number = Math.random,
): string[] {
  const result = [...options];

  for (let index = result.length - 1; index > 0; index -= 1) {
    const swapWith = Math.floor(random() * (index + 1));
    const current = result[index]!;

    result[index] = result[swapWith]!;
    result[swapWith] = current;
  }

  return result;
}

/**
 * Shuffles word-order tiles; reshuffles a few times when the result happens to
 * be the right order, which with short sentences is not rare.
 */
export function shuffleTiles(tiles: readonly string[], random: () => number = Math.random): string[] {
  const attempts = 5;
  let shuffled = shuffleOptions(tiles, random);

  for (let attempt = 1; attempt < attempts && shuffled.join(' ') === tiles.join(' '); attempt += 1) {
    shuffled = shuffleOptions(tiles, random);
  }

  return shuffled;
}

export interface SessionPreview {
  /** Reviews the next session will contain. */
  readonly due: number;
  /** Unseen exercises the next session will introduce. */
  readonly fresh: number;
  /** Free practice that tops up the session; 0 when nothing is scheduled (the session is then all practice). */
  readonly practice: number;
  /** Unseen exercises left in total, for offering an extra session. */
  readonly unseen: number;
  /** Due cards that today's review limit allows, which can exceed one session. */
  readonly totalDue: number;
  /** Due cards today's review limit keeps for another day. */
  readonly heldBack: number;
  /** New items today's limit still allows; 0 with unseen items left means the limit is reached. */
  readonly newLeft: number;
}

/**
 * What `buildSession` would pick right now, without building the queue. With
 * several decks the session starts at a random deck, so its split between
 * reviews and new items can differ from this one by one per deck.
 */
export function sessionPreview(
  items: readonly ItemMeta[],
  cards: Readonly<Record<string, CardState>>,
  options: Omit<SessionOptions, 'random'>,
  now: number,
): SessionPreview {
  const split = splitPools(items, cards, now, options.reviewsLeft);
  const everyDue = splitPools(items, cards, now, Number.POSITIVE_INFINITY).due.length;
  const quotas = allocateSlots(poolsByDeck(items, split), options.sessionSize ?? SESSION_SIZE, options.newLeft, 0);

  const sessionDue = quotas.reduce((sum, quota) => sum + quota.due, 0);
  const sessionFresh = quotas.reduce((sum, quota) => sum + quota.fresh, 0);

  const scheduled = sessionDue + sessionFresh;
  const known = items.filter((item) => cards[item.id] !== undefined).length;
  const practice = scheduled === 0 ? 0 : Math.max(0, Math.min((options.sessionSize ?? SESSION_SIZE) - scheduled, known - sessionDue));

  return {
    due: sessionDue,
    fresh: sessionFresh,
    practice,
    unseen: split.fresh.length,
    totalDue: split.due.length,
    heldBack: everyDue - split.due.length,
    newLeft: options.newLeft,
  };
}
