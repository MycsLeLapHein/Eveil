import { Alarm } from '../types/alarm';
import { getNextOccurrence } from '../data/defaults';

/**
 * Protection contre la désactivation des réveils.
 *
 * - free      : plus de 12 h avant la sonnerie (ou réveil déjà inactif), modification libre.
 * - challenge : moins de 12 h avant la sonnerie, il faut réussir un calcul mental expert.
 * - locked    : un réveil sonne ou vient de sonner, et celui-ci est programmé dans la fenêtre
 *               de verrouillage qui suit. Il ne peut être arrêté que par son propre défi,
 *               après avoir sonné (chaîne de réveils).
 */
export type AlarmGuardLevel = 'free' | 'challenge' | 'locked';

export const FREE_CHANGE_HOURS = 12;
export const DEFAULT_LOCK_WINDOW_MIN = 30;
export const LOCK_WINDOW_OPTIONS = [15, 30, 45, 60, 90, 120];

export interface AlarmGuardContext {
  now: Date;
  /** Epoch ms of the last real (non-test) ring, persisted so the lock survives app restarts. */
  lastRingAt: number | null;
  /** True while an alarm is ringing right now. */
  ringing: boolean;
  lockWindowMin: number;
}

export interface AlarmGuardStatus {
  level: AlarmGuardLevel;
  nextAt: Date | null;
}

export function getAlarmGuard(alarm: Alarm, ctx: AlarmGuardContext): AlarmGuardStatus {
  if (!alarm.enabled) return { level: 'free', nextAt: null };
  const nextAt = getNextOccurrence(alarm, ctx.now);
  if (!nextAt) return { level: 'free', nextAt: null };

  const anchor = ctx.ringing ? ctx.now.getTime() : ctx.lastRingAt;
  if (anchor !== null && nextAt.getTime() <= anchor + ctx.lockWindowMin * 60_000) {
    return { level: 'locked', nextAt };
  }

  if (nextAt.getTime() - ctx.now.getTime() > FREE_CHANGE_HOURS * 3_600_000) {
    return { level: 'free', nextAt };
  }
  return { level: 'challenge', nextAt };
}

/** An edit that could stop or delay the alarm (time, days, on/off, mission or difficulty). */
export function isWeakeningEdit(before: Alarm, after: Alarm): boolean {
  return (
    before.time !== after.time ||
    before.enabled !== after.enabled ||
    before.mission !== after.mission ||
    before.difficulty !== after.difficulty ||
    before.days.length !== after.days.length ||
    before.days.some((d) => !after.days.includes(d))
  );
}
