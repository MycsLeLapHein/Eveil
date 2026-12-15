/** Ajout rapide : une série de réveils entre deux heures, à intervalle fixe. */

export const QUICK_ADD_MAX = 100;
export const QUICK_ADD_INTERVALS = [1, 2, 3, 5, 10, 15];

export type QuickAddResult =
  | {
      ok: true;
      times: string[];
      /** true pour les heures après minuit : elles sonnent le lendemain des jours choisis. */
      nextDay: boolean[];
    }
  | { ok: false; error: string; count?: number };

const toMinutes = (hhmm: string): number => {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
};

const toHhmm = (total: number): string => {
  const t = ((total % 1440) + 1440) % 1440;
  return `${Math.floor(t / 60).toString().padStart(2, '0')}:${(t % 60).toString().padStart(2, '0')}`;
};

/**
 * Heures de la série, début et fin incluses (fin incluse seulement si elle tombe sur l'intervalle).
 * Une fin plus tôt que le début passe minuit (ex. 23:30 → 00:30).
 */
export function buildQuickAddTimes(start: string, end: string, intervalMin: number): QuickAddResult {
  if (!Number.isFinite(intervalMin) || intervalMin < 1 || intervalMin > 180) {
    return { ok: false, error: 'L’intervalle doit être entre 1 et 180 minutes.' };
  }
  const from = toMinutes(start);
  let to = toMinutes(end);
  if (to === from) {
    return { ok: false, error: 'L’heure de fin doit être différente de l’heure de début.' };
  }
  if (to < from) to += 1440;
  const count = Math.floor((to - from) / intervalMin) + 1;
  if (count > QUICK_ADD_MAX) {
    return {
      ok: false,
      count,
      error: `Ça ferait ${count} réveils, le maximum est ${QUICK_ADD_MAX}. Augmentez l’intervalle ou réduisez la plage.`,
    };
  }
  const times: string[] = [];
  const nextDay: boolean[] = [];
  for (let t = from; t <= to; t += intervalMin) {
    times.push(toHhmm(t));
    nextDay.push(t >= 1440);
  }
  return { ok: true, times, nextDay };
}

/** Jours d'un réveil de la série : décalés d'un jour s'il tombe après minuit (lundi → mardi). */
export function shiftDaysAfterMidnight<T extends number>(days: T[], nextDay: boolean): T[] {
  if (!nextDay) return [...days];
  return days.map((d) => ((d + 1) % 7) as T);
}
