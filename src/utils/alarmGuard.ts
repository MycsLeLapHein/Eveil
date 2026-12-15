import { Alarm } from '../types/alarm';
import { getNextOccurrence } from '../data/defaults';

/**
 * Protection contre la désactivation des réveils.
 *
 * - free      : plus de 12 h avant la sonnerie (ou réveil déjà inactif), modification libre.
 * - challenge : moins de 12 h avant la sonnerie (ou un rappel en attente), il faut le code PIN.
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
  /** Rappel (snooze) en attente : il compte comme la prochaine sonnerie de ce réveil. */
  snooze?: { alarmId: string; resumeAt: number } | null;
}

export interface AlarmGuardStatus {
  level: AlarmGuardLevel;
  nextAt: Date | null;
}

export function getAlarmGuard(alarm: Alarm, ctx: AlarmGuardContext): AlarmGuardStatus {
  // Un rappel en attente compte même si le réveil est inactif (réveil unique déjà sonné).
  const snoozeAt =
    ctx.snooze && ctx.snooze.alarmId === alarm.id && ctx.snooze.resumeAt > ctx.now.getTime()
      ? new Date(ctx.snooze.resumeAt)
      : null;
  const regularAt = alarm.enabled ? getNextOccurrence(alarm, ctx.now) : null;
  const nextAt =
    snoozeAt && (!regularAt || snoozeAt.getTime() < regularAt.getTime()) ? snoozeAt : regularAt;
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

/**
 * Une modification qui pourrait empêcher le réveil de réveiller : heure, jours, activation,
 * défi, mais aussi son (sonnerie, volume baissé, montée progressive), rappels plus longs ou
 * plus nombreux, vérification du réveil ou vibration montre coupées.
 */
export function isWeakeningEdit(before: Alarm, after: Alarm): boolean {
  const snoozeAllowance = (a: Alarm) => (a.maxSnoozes === 0 ? Infinity : a.maxSnoozes);
  return (
    before.time !== after.time ||
    before.ringtone !== after.ringtone ||
    after.volume < before.volume ||
    (!before.crescendo && after.crescendo) ||
    (before.snoozeMinutes === 0 && after.snoozeMinutes > 0) ||
    after.snoozeMinutes > before.snoozeMinutes ||
    (after.snoozeMinutes > 0 && snoozeAllowance(after) > snoozeAllowance(before)) ||
    (before.wakeUpCheck && !after.wakeUpCheck) ||
    (after.wakeUpCheck && after.wakeUpCheckDelayMin !== before.wakeUpCheckDelayMin) ||
    ((before.watchVibration ?? true) && !(after.watchVibration ?? true)) ||
    (after.mission === 'photo' && before.photoTargetColor !== after.photoTargetColor) ||
    before.enabled !== after.enabled ||
    before.mission !== after.mission ||
    before.difficulty !== after.difficulty ||
    before.days.length !== after.days.length ||
    before.days.some((d) => !after.days.includes(d))
  );
}
