import { Alarm } from '../types/alarm';
import { getNextOccurrence } from '../data/defaults';

/**
 * Protection contre la désactivation des réveils.
 *
 * - free      : plus de 12 h avant la sonnerie (ou réveil déjà inactif), modification libre.
 * - challenge : moins de 12 h avant la sonnerie, il faut réussir un calcul mental expert.
 *               Vaut aussi pour les réveils qui suivent un réveil qui vient de sonner :
 *               une fois levé, on peut toujours les couper avec ce calcul.
 */
export type AlarmGuardLevel = 'free' | 'challenge';

export const FREE_CHANGE_HOURS = 12;

export interface AlarmGuardContext {
  now: Date;
}

export interface AlarmGuardStatus {
  level: AlarmGuardLevel;
  nextAt: Date | null;
}

export function getAlarmGuard(alarm: Alarm, ctx: AlarmGuardContext): AlarmGuardStatus {
  if (!alarm.enabled) return { level: 'free', nextAt: null };
  const nextAt = getNextOccurrence(alarm, ctx.now);
  if (!nextAt) return { level: 'free', nextAt: null };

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
