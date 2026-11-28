import { describe, expect, it } from 'vitest';

import {
  INITIAL_PROGRESS,
  PRACTICE_XP_CORRECT,
  XP_GOAL_BONUS,
  currentStreak,
  dayKey,
  recordAnswer,
  recordSessionCompleted,
  sessionCompletedToday,
  type Progress,
} from '../../src/core/gamification.ts';
import { SessionMode } from '../../src/core/session.ts';

/** Local noon, so a timezone shift cannot move these timestamps to another day. */
function localNoon(year: number, month: number, day: number): number {
  return new Date(year, month - 1, day, 12, 0, 0).getTime();
}

const DAY_ONE = localNoon(2026, 1, 15);
const DAY_TWO = localNoon(2026, 1, 16);
const DAY_FOUR = localNoon(2026, 1, 18);

function withProgress(patch: Partial<Progress>): Progress {
  return { ...INITIAL_PROGRESS, ...patch };
}

describe('recordAnswer', () => {
  it('awards base XP for a correct answer and nothing for a wrong one', () => {
    expect(recordAnswer(INITIAL_PROGRESS, true, DAY_ONE).xpGained).toBe(10);
    expect(recordAnswer(INITIAL_PROGRESS, false, DAY_ONE).xpGained).toBe(0);
  });

  it('pays a growing combo bonus that stops at the cap', () => {
    const atCombo = (combo: number): number =>
      recordAnswer(withProgress({ combo }), true, DAY_ONE).xpGained;

    expect(atCombo(0)).toBe(10);
    expect(atCombo(1)).toBe(11);
    expect(atCombo(5)).toBe(15);
    expect(atCombo(100)).toBe(15);
  });

  it('resets the combo on a wrong answer but keeps the best', () => {
    const outcome = recordAnswer(withProgress({ combo: 7, bestCombo: 7 }), false, DAY_ONE);

    expect(outcome.progress.combo).toBe(0);
    expect(outcome.progress.bestCombo).toBe(7);
  });

  it('never moves the streak on its own — only a completed session does', () => {
    const answered = recordAnswer(INITIAL_PROGRESS, true, DAY_ONE).progress;

    expect(answered.streakDays).toBe(0);
    expect(answered.lastSessionDay).toBeNull();
    expect(answered.answersToday).toBe(1);
  });

  it('pays the goal bonus exactly once, on the answer that reaches it', () => {
    const almost = withProgress({ dailyGoal: 3, answersToday: 2, lastActiveDay: dayKey(DAY_ONE) });

    const reaching = recordAnswer(almost, true, DAY_ONE);
    const beyond = recordAnswer(reaching.progress, true, DAY_ONE);

    expect(reaching.goalJustReached).toBe(true);
    expect(reaching.xpGained).toBe(10 + 50);
    expect(beyond.goalJustReached).toBe(false);
    expect(beyond.progress.goalDaysReached).toBe(1);
  });

  it('does not pay the goal bonus again after the goal is raised the same day', () => {
    const almost = withProgress({ dailyGoal: 3, answersToday: 2, lastActiveDay: dayKey(DAY_ONE) });
    const reached = recordAnswer(almost, true, DAY_ONE).progress;

    const raised = { ...reached, dailyGoal: 4 };
    const afterRaise = recordAnswer(raised, true, DAY_ONE);

    expect(afterRaise.goalJustReached).toBe(false);
    expect(afterRaise.progress.goalDaysReached).toBe(1);
  });

  it('pays the goal bonus again on the next day', () => {
    const reachedYesterday = withProgress({
      dailyGoal: 1,
      answersToday: 1,
      lastActiveDay: dayKey(DAY_ONE),
      goalReachedDay: dayKey(DAY_ONE),
      goalDaysReached: 1,
    });

    const today = recordAnswer(reachedYesterday, true, DAY_TWO);

    expect(today.goalJustReached).toBe(true);
    expect(today.progress.goalDaysReached).toBe(2);
  });

  it('counts only correct answers towards the daily goal', () => {
    const almost = withProgress({ dailyGoal: 3, answersToday: 2, lastActiveDay: dayKey(DAY_ONE) });

    const wrong = recordAnswer(almost, false, DAY_ONE);
    const right = recordAnswer(wrong.progress, true, DAY_ONE);

    expect(wrong.progress.answersToday).toBe(2);
    expect(wrong.goalJustReached).toBe(false);
    expect(right.progress.answersToday).toBe(3);
    expect(right.goalJustReached).toBe(true);
  });

  it('pays a practice answer the token amount plus the same combo bonus as a review', () => {
    const atCombo = (combo: number): number =>
      recordAnswer(withProgress({ combo, lastActiveDay: dayKey(DAY_ONE) }), true, DAY_ONE, undefined, SessionMode.Practice)
        .xpGained;

    expect(atCombo(0)).toBe(PRACTICE_XP_CORRECT);
    expect(atCombo(4)).toBe(PRACTICE_XP_CORRECT + 4);
    expect(atCombo(100)).toBe(PRACTICE_XP_CORRECT + 5);
  });

  it('pays nothing for a wrong practice answer', () => {
    const onCombo = withProgress({ combo: 4, lastActiveDay: dayKey(DAY_ONE) });

    expect(recordAnswer(onCombo, false, DAY_ONE, undefined, SessionMode.Practice).xpGained).toBe(0);
  });

  it('counts a practice answer towards the daily goal', () => {
    const almost = withProgress({ dailyGoal: 3, answersToday: 2, lastActiveDay: dayKey(DAY_ONE) });

    const reaching = recordAnswer(almost, true, DAY_ONE, undefined, SessionMode.Practice);

    expect(reaching.progress.answersToday).toBe(3);
    expect(reaching.goalJustReached).toBe(true);
    expect(reaching.xpGained).toBe(PRACTICE_XP_CORRECT + XP_GOAL_BONUS);
  });

  it('resets the daily counter on a new day', () => {
    const yesterday = withProgress({ answersToday: 12, lastActiveDay: dayKey(DAY_ONE) });

    expect(recordAnswer(yesterday, true, DAY_TWO).progress.answersToday).toBe(1);
  });

  it('reports a badge only the first time it is earned', () => {
    const first = recordAnswer(INITIAL_PROGRESS, true, DAY_ONE);
    const second = recordAnswer(first.progress, true, DAY_ONE);

    expect(first.newBadges).toContain('first-steps');
    expect(second.newBadges).not.toContain('first-steps');
    expect(second.progress.unlockedBadges).toContain('first-steps');
  });

  it('awards the first-steps badge for the first correct answer, not the first answer', () => {
    const wrong = recordAnswer(INITIAL_PROGRESS, false, DAY_ONE);
    const right = recordAnswer(wrong.progress, true, DAY_ONE);

    expect(wrong.newBadges).not.toContain('first-steps');
    expect(right.newBadges).toContain('first-steps');
  });
});

describe('recordSessionCompleted', () => {
  it('extends the streak on consecutive days and restarts after a gap', () => {
    const first = recordSessionCompleted(INITIAL_PROGRESS, DAY_ONE).progress;
    const second = recordSessionCompleted(first, DAY_TWO).progress;
    const afterGap = recordSessionCompleted(second, DAY_FOUR).progress;

    expect(first.streakDays).toBe(1);
    expect(second.streakDays).toBe(2);
    expect(afterGap.streakDays).toBe(1);
    expect(afterGap.bestStreakDays).toBe(2);
  });

  it('counts a second session on the same day as the same streak day', () => {
    const first = recordSessionCompleted(INITIAL_PROGRESS, DAY_ONE);
    const second = recordSessionCompleted(first.progress, DAY_ONE + 3_600_000);

    expect(first.streakExtended).toBe(true);
    expect(second.streakExtended).toBe(false);
    expect(second.progress.streakDays).toBe(1);
    expect(sessionCompletedToday(second.progress, DAY_ONE)).toBe(true);
  });

  it('keeps the streak when the clock is set back a day', () => {
    const progress = withProgress({ lastSessionDay: dayKey(DAY_TWO), streakDays: 5 });

    expect(recordSessionCompleted(progress, DAY_ONE).progress.streakDays).toBe(5);
  });

  it('unlocks streak badges when the session reaches them', () => {
    const progress = withProgress({ lastSessionDay: dayKey(DAY_ONE), streakDays: 2, bestStreakDays: 2 });

    expect(recordSessionCompleted(progress, DAY_TWO).newBadges).toContain('streak-3');
  });
});

describe('currentStreak', () => {
  it('keeps the streak alive today and the day after, then shows it as broken', () => {
    const progress = withProgress({ lastSessionDay: dayKey(DAY_ONE), streakDays: 4 });

    expect(currentStreak(progress, DAY_ONE)).toBe(4);
    expect(currentStreak(progress, DAY_TWO)).toBe(4);
    expect(currentStreak(progress, DAY_FOUR)).toBe(0);
  });
});
