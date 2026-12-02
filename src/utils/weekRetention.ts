import { SleepLogEntry } from '../types/alarm';

/**
 * Returns the local Monday date ("YYYY-MM-DD") of the ISO/French week (Lundi -> Dimanche)
 * for the given date.
 */
export function getMondayWeekKey(date: Date = new Date()): string {
  const d = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const day = d.getDay(); // 0 = Dimanche, 1 = Lundi, ..., 6 = Samedi
  const diffToMonday = day === 0 ? -6 : 1 - day;
  d.setDate(d.getDate() + diffToMonday);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const dayNum = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${dayNum}`;
}

/**
 * Formats the active Monday -> Sunday range and next Monday auto-purge date in French.
 */
export function getCurrentWeekInfoFrench(now: Date = new Date()): {
  weekKey: string;
  rangeLabel: string;
  nextPurgeLabel: string;
} {
  const weekKey = getMondayWeekKey(now);
  const monday = new Date(`${weekKey}T12:00:00`);
  const sunday = new Date(monday);
  sunday.setDate(monday.getDate() + 6);
  const nextMonday = new Date(monday);
  nextMonday.setDate(monday.getDate() + 7);

  const fmt = (d: Date) =>
    d.toLocaleDateString('fr-FR', {
      weekday: 'short',
      day: 'numeric',
      month: 'short',
    });

  return {
    weekKey,
    rangeLabel: `Du ${fmt(monday)} au ${fmt(sunday)}`,
    nextPurgeLabel: fmt(nextMonday),
  };
}

/**
 * Computes the weekKey of an existing SleepLogEntry from its explicit weekKey or date.
 */
export function getLogWeekKey(entry: SleepLogEntry): string {
  if (entry.weekKey && /^\d{4}-\d{2}-\d{2}$/.test(entry.weekKey)) {
    return entry.weekKey;
  }
  const parsed = new Date(`${entry.date}T12:00:00`);
  if (Number.isNaN(parsed.getTime())) {
    return getMondayWeekKey();
  }
  return getMondayWeekKey(parsed);
}

/**
 * Keeps only logs from the current Monday -> Sunday week.
 * Entries from previous weeks are returned in `expired` so their native audio clips can be deleted.
 */
export function partitionCurrentWeekLogs(
  logs: SleepLogEntry[],
  now: Date = new Date()
): { kept: SleepLogEntry[]; expired: SleepLogEntry[] } {
  const currentWeek = getMondayWeekKey(now);
  const kept: SleepLogEntry[] = [];
  const expired: SleepLogEntry[] = [];
  for (const log of logs) {
    const key = getLogWeekKey(log);
    if (key >= currentWeek) {
      kept.push(log.weekKey ? log : { ...log, weekKey: key });
    } else {
      expired.push(log);
    }
  }
  return { kept, expired };
}
