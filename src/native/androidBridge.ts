import { Alarm, RingtoneId, SleepAudioClip, SoundPeakEvent } from '../types/alarm';
import { getNextOccurrence } from '../data/defaults';

export interface AndroidPermissionStatus {
  overlay: boolean;
  exactAlarm: boolean;
  battery: boolean;
  notifications: boolean;
  fullScreenIntent?: boolean;
  microphone?: boolean;
  camera?: boolean;
  deviceAdmin?: boolean;
  canInstallPackages?: boolean;
  alarmVolumePercent: number;
}

export interface NativeSleepMonitorSnapshot {
  running: boolean;
  startedAt: number;
  micEnabled: boolean;
  micActive: boolean;
  level: number;
  soundPeaks: number;
  soundEvents: SoundPeakEvent[];
  audioClips?: SleepAudioClip[];
}

export interface SaveAudioResult {
  ok: boolean;
  fileName?: string;
  location?: string;
  error?: string;
}

export interface AntiCheatConfig {
  preventVolumeDown: boolean;
  preventAppExit: boolean;
}

export type UpdateStatusState =
  | 'idle'
  | 'checking'
  | 'up_to_date'
  | 'available'
  | 'downloading'
  | 'ready'
  | 'error';

export interface AndroidUpdateStatus {
  state: UpdateStatusState;
  autoUpdateEnabled: boolean;
  repo: string;
  repoOverride: string;
  defaultRepo: string;
  currentVersionName: string;
  currentVersionCode: number;
  latestVersionName: string;
  latestVersionCode: number;
  progress: number;
  notes: string;
  message: string;
  canInstallPackages: boolean;
  hasDownloadedApk: boolean;
}

interface EveilAndroidNative {
  getPermissionsJson: () => string;
  getUpdateStateJson?: () => string;
  setAutoUpdateConfig?: (enabled: boolean, repoOverride: string) => void;
  checkForUpdates?: (autoDownload: boolean) => void;
  installDownloadedUpdate?: () => void;
  requestInstallPackagesPermission?: () => void;
  setAntiCheatConfig?: (preventVolumeDown: boolean, preventAppExit: boolean) => void;
  setRandomRingtoneExclusions?: (excludedCsv: string) => void;
  requestDeviceAdmin?: () => void;
  removeDeviceAdmin?: () => void;
  requestOverlayPermission: () => void;
  requestExactAlarmPermission: () => void;
  requestIgnoreBatteryOptimization: () => void;
  requestNotificationPermission: () => void;
  requestFullScreenIntentPermission?: () => void;
  requestMicrophonePermission?: () => void;
  requestCameraPermission?: () => void;
  setActiveAlarmId?: (alarmId: string) => void;
  startNativeSleepMonitor?: (startedAtMs: number, micEnabled: boolean) => void;
  stopNativeSleepMonitor?: () => void;
  getNativeSleepMonitorJson?: () => string;
  saveSleepClipToPhone?: (relativePath: string, displayName: string) => string;
  saveNightAudioToPhone?: (relativePathsJson: string, displayName: string) => string;
  deleteSleepClip?: (relativePath: string) => void;
  purgeExpiredSleepClips?: () => number;
  startAlarmSound: (
    ringtoneId: string,
    volume: number,
    crescendo: boolean,
    vibrate: boolean,
    watchVibration: boolean,
    label: string,
    isActiveAlarm: boolean
  ) => void;
  stopAlarmSound: () => void;
  playCheckChime: () => void;
  testWatchVibration?: () => void;
  /** Renvoie le nombre de réveils non programmés (anciennes versions : undefined). */
  syncScheduledAlarms: (alarmsJson: string) => number | void;
  setSystemBarsTheme?: (isDark: boolean) => void;
  getSystemAccentHex?: (isDark: boolean) => string;
}

declare global {
  interface Window {
    EveilAndroid?: EveilAndroidNative;
    __eveilNativeTriggerAlarm?: (alarmId: string) => void;
    __eveilNativeTriggerWakeCheck?: (alarmId: string) => void;
    __eveilNativeOpenTab?: (tab: string) => void;
  }
}

export function isAndroidApk(): boolean {
  return typeof window !== 'undefined' && typeof window.EveilAndroid !== 'undefined';
}

export function getAndroidPermissions(): AndroidPermissionStatus | null {
  if (!isAndroidApk()) return null;
  try {
    return JSON.parse(window.EveilAndroid!.getPermissionsJson()) as AndroidPermissionStatus;
  } catch {
    return null;
  }
}

export function getAndroidUpdateStatus(): AndroidUpdateStatus | null {
  if (!isAndroidApk() || !window.EveilAndroid?.getUpdateStateJson) return null;
  try {
    return JSON.parse(window.EveilAndroid.getUpdateStateJson()) as AndroidUpdateStatus;
  } catch {
    return null;
  }
}

export function setAndroidAutoUpdateConfig(enabled: boolean, repoOverride: string): void {
  window.EveilAndroid?.setAutoUpdateConfig?.(enabled, repoOverride);
}

export function checkAndroidUpdates(autoDownload = true): void {
  window.EveilAndroid?.checkForUpdates?.(autoDownload);
}

export function installAndroidUpdate(): void {
  window.EveilAndroid?.installDownloadedUpdate?.();
}

export function requestInstallPackagesPermission(): void {
  window.EveilAndroid?.requestInstallPackagesPermission?.();
}

export function syncAntiCheatWithAndroid(config: AntiCheatConfig): void {
  window.EveilAndroid?.setAntiCheatConfig?.(config.preventVolumeDown, config.preventAppExit);
}

export function syncRandomExclusionsWithAndroid(excluded: readonly string[]): void {
  window.EveilAndroid?.setRandomRingtoneExclusions?.(excluded.join(','));
}

export function requestAndroidDeviceAdmin(): void {
  window.EveilAndroid?.requestDeviceAdmin?.();
}

export function removeAndroidDeviceAdmin(): void {
  window.EveilAndroid?.removeDeviceAdmin?.();
}

export function requestOverlayPermission(): void {
  window.EveilAndroid?.requestOverlayPermission();
}

export function requestExactAlarmPermission(): void {
  window.EveilAndroid?.requestExactAlarmPermission();
}

export function requestBatteryExemption(): void {
  window.EveilAndroid?.requestIgnoreBatteryOptimization();
}

export function requestNotificationPermission(): void {
  window.EveilAndroid?.requestNotificationPermission();
}

export function requestFullScreenIntentPermission(): void {
  window.EveilAndroid?.requestFullScreenIntentPermission?.();
}

export function setNativeActiveAlarmId(alarmId: string): void {
  window.EveilAndroid?.setActiveAlarmId?.(alarmId);
}

export function requestMicrophonePermission(): void {
  window.EveilAndroid?.requestMicrophonePermission?.();
}

export function requestCameraPermission(): void {
  window.EveilAndroid?.requestCameraPermission?.();
}

export function startNativeSleepMonitor(startedAtMs: number, micEnabled: boolean): void {
  window.EveilAndroid?.startNativeSleepMonitor?.(startedAtMs, micEnabled);
}

export function stopNativeSleepMonitor(): void {
  window.EveilAndroid?.stopNativeSleepMonitor?.();
}

export function getNativeSleepMonitor(): NativeSleepMonitorSnapshot | null {
  if (!isAndroidApk() || !window.EveilAndroid?.getNativeSleepMonitorJson) return null;
  try {
    return JSON.parse(
      window.EveilAndroid.getNativeSleepMonitorJson()
    ) as NativeSleepMonitorSnapshot;
  } catch {
    return null;
  }
}

export function saveSleepClipToPhone(
  relativePath: string,
  displayName: string
): SaveAudioResult {
  if (!isAndroidApk() || !window.EveilAndroid?.saveSleepClipToPhone) {
    return { ok: false, error: 'Disponible dans l’application Android.' };
  }
  try {
    return JSON.parse(
      window.EveilAndroid.saveSleepClipToPhone(relativePath, displayName)
    ) as SaveAudioResult;
  } catch {
    return { ok: false, error: 'Erreur lors de la sauvegarde.' };
  }
}

export function saveNightAudioToPhone(
  relativePaths: string[],
  displayName: string
): SaveAudioResult {
  if (!isAndroidApk() || !window.EveilAndroid?.saveNightAudioToPhone) {
    return { ok: false, error: 'Disponible dans l’application Android.' };
  }
  try {
    return JSON.parse(
      window.EveilAndroid.saveNightAudioToPhone(JSON.stringify(relativePaths), displayName)
    ) as SaveAudioResult;
  } catch {
    return { ok: false, error: 'Erreur lors de la sauvegarde.' };
  }
}

export function deleteNativeSleepClip(relativePath: string): void {
  window.EveilAndroid?.deleteSleepClip?.(relativePath);
}

export function purgeExpiredSleepClips(): number {
  try {
    return window.EveilAndroid?.purgeExpiredSleepClips?.() ?? 0;
  } catch {
    return 0;
  }
}

export interface WakeUpCheckSchedule {
  alarmId: string;
  alarmLabel: string;
  checkAt: number;
  ringtone: RingtoneId;
  volume: number;
}

/**
 * Envoie les prochaines sonneries (y compris rappels et vérification de réveil) à AlarmManager.
 * Renvoie le nombre de réveils qu'Android a refusé de programmer (limite d'environ 500 alarmes par app),
 * 0 si tout va bien.
 */
export function syncAlarmsWithAndroid(
  alarms: Alarm[],
  snoozeOverride?: { alarmId: string; resumeAt: number } | null,
  wakeUpCheck?: WakeUpCheckSchedule | null,
  recentlyFiredMap?: Record<string, number>
): number {
  if (!isAndroidApk()) return 0;
  const nowMs = Date.now();
  const isSnoozed = (a: Alarm) =>
    !!snoozeOverride && snoozeOverride.alarmId === a.id && snoozeOverride.resumeAt > nowMs;

  const payload: Array<Record<string, unknown>> = alarms
    // Un réveil unique déjà sonné est inactif, mais son rappel doit quand même sonner.
    .filter((a) => a.enabled || isSnoozed(a))
    .map((a) => {
      // Si l'alarme vient tout juste de sonner (ex. déclenchée quelques ms avant :00),
      // on avance la référence de 65 s pour ne jamais reprogrammer la même minute (évite double sonnerie).
      const firedAt = recentlyFiredMap?.[a.id] ?? 0;
      const fromDate =
        firedAt > 0 && nowMs - firedAt < 65_000 ? new Date(nowMs + 65_000) : new Date(nowMs);
      const nextDate = getNextOccurrence(a, fromDate);
      let triggerAtMs = nextDate ? nextDate.getTime() : 0;
      if (isSnoozed(a)) {
        triggerAtMs = snoozeOverride!.resumeAt;
      }
      return {
        id: a.id,
        // Heure et jours : le natif reprogramme seul la prochaine occurrence après chaque sonnerie.
        time: a.time,
        days: a.enabled ? a.days : [],
        label: a.label,
        ringtone: a.ringtone,
        volume: a.volume,
        crescendo: a.crescendo,
        watchVibration: a.watchVibration ?? true,
        isWakeCheck: false,
        triggerAtMs,
      };
    })
    .filter((item) => (item.triggerAtMs as number) > nowMs);

  // Programme aussi la vérification de réveil côté natif pour survivre écran éteint / mode Doze
  if (wakeUpCheck && wakeUpCheck.checkAt > nowMs) {
    payload.push({
      id: `wake-check:${wakeUpCheck.alarmId}`,
      alarmId: wakeUpCheck.alarmId,
      time: '',
      days: [],
      label: wakeUpCheck.alarmLabel,
      ringtone: wakeUpCheck.ringtone,
      volume: wakeUpCheck.volume,
      crescendo: false,
      watchVibration: true,
      isWakeCheck: true,
      triggerAtMs: wakeUpCheck.checkAt,
    });
  }

  try {
    const failed = Number(window.EveilAndroid!.syncScheduledAlarms(JSON.stringify(payload)));
    return Number.isFinite(failed) && failed > 0 ? failed : 0;
  } catch {
    // Échec de sérialisation du pont Android
    return 0;
  }
}

export function startNativeAlarmSound(
  ringtoneId: RingtoneId,
  volume: number,
  crescendo: boolean,
  vibrate: boolean,
  watchVibration = true,
  label = 'Réveil',
  isActiveAlarm = false
): boolean {
  if (!isAndroidApk()) return false;
  window.EveilAndroid!.startAlarmSound(
    ringtoneId,
    volume,
    crescendo,
    vibrate,
    watchVibration,
    label,
    isActiveAlarm
  );
  return true;
}

export function stopNativeAlarmSound(): boolean {
  if (!isAndroidApk()) return false;
  window.EveilAndroid!.stopAlarmSound();
  return true;
}

export function playNativeCheckChime(): boolean {
  if (!isAndroidApk()) return false;
  window.EveilAndroid!.playCheckChime();
  return true;
}

export function testNativeWatchVibration(): boolean {
  if (!isAndroidApk() || !window.EveilAndroid?.testWatchVibration) return false;
  window.EveilAndroid.testWatchVibration();
  return true;
}

export function syncAndroidSystemBars(isDark: boolean): void {
  window.EveilAndroid?.setSystemBarsTheme?.(isDark);
}

export function getAndroidSystemAccent(isDark: boolean): string | null {
  try {
    const hex = window.EveilAndroid?.getSystemAccentHex?.(isDark);
    if (hex && /^#[0-9A-Fa-f]{6}$/.test(hex)) return hex;
    return null;
  } catch {
    return null;
  }
}
