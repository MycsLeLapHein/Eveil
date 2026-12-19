import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlarmClock,
  Brain,
  Check,
  Download,
  Lock,
  Moon,
  Pencil,
  Play,
  Plus,
  SlidersHorizontal,
  Trash2,
  Volume2,
  ChevronDown,
} from 'lucide-react';
import {
  ActiveSleepSession,
  ActiveSnooze,
  Alarm,
  AmbientSoundId,
  AppTab,
  PendingWakeUpCheck,
  RingtoneId,
  SleepAudioClip,
  SleepLogEntry,
  SoundPeakEvent,
} from './types/alarm';
import {
  DEFAULT_ALARMS,
  DEFAULT_SLEEP_LOGS,
  DIFFICULTY_LABELS,
  formatCountdownFrench,
  formatDaysSummary,
  getNextOccurrence,
  MISSION_LABELS,
  RINGTONES,
} from './data/defaults';
import { soundEngine, setRandomExclusions, CONCRETE_RINGTONE_IDS } from './audio/soundEngine';
import { AlarmEditorDrawer } from './components/AlarmEditorDrawer';
import { RingingOverlay } from './components/RingingOverlay';
import { SleepTrackerView } from './components/SleepTrackerView';
import { SoundCatalogView } from './components/SoundCatalogView';
import { MissionLabView } from './components/MissionLabView';
import { OptionsView } from './components/OptionsView';
import { CircularClockDial } from './components/CircularClockDial';
import { ACCENT_PALETTES, AccentPaletteId, resolvePaletteTone, ThemeMode } from './data/themes';
import { downloadStandaloneHtml } from './utils/exportStandaloneHtml';
import {
  DEFAULT_LOCK_WINDOW_MIN,
  FREE_CHANGE_HOURS,
  getAlarmGuard,
  isWeakeningEdit,
} from './utils/alarmGuard';
import { PinPad, PinSetup } from './components/PinPad';
import {
  AndroidUpdateStatus,
  AntiCheatConfig,
  deleteNativeSleepClip,
  getAndroidPermissions,
  getAndroidSystemAccent,
  getAndroidUpdateStatus,
  getNativeSleepMonitor,
  installAndroidUpdate,
  isAndroidApk,
  NativeSleepMonitorSnapshot,
  purgeExpiredSleepClips,
  startNativeSleepMonitor,
  stopNativeSleepMonitor,
  syncAlarmsWithAndroid,
  syncAndroidSystemBars,
  syncAntiCheatWithAndroid,
  syncRandomExclusionsWithAndroid,
} from './native/androidBridge';
import { getMondayWeekKey, partitionCurrentWeekLogs } from './utils/weekRetention';

const ALARMS_KEY = 'eveil_alarms_v1';
const LOGS_KEY = 'eveil_sleep_logs_v1';
const THEME_KEY = 'eveil_theme_mode_v2';
const ACCENT_KEY = 'eveil_accent_palette_v1';
const DEFAULT_RINGTONE_KEY = 'eveil_default_ringtone_v1';
const ANTICHEAT_KEY = 'eveil_anticheat_v1';
const RANDOM_EXCLUDED_KEY = 'eveil_random_excluded_v1';
const WEB_UPDATE_KEY = 'eveil_web_update_cfg_v1';
const ACTIVE_SLEEP_KEY = 'eveil_active_sleep_session_v1';
const ACTIVE_SNOOZE_KEY = 'eveil_active_snooze_v1';
const PENDING_CHECK_KEY = 'eveil_pending_wake_check_v1';
const LAST_RING_KEY = 'eveil_last_ring_at_v1';
const LOCK_WINDOW_KEY = 'eveil_lock_window_min_v1';
const ALARM_VOLUME_KEY = 'eveil_alarm_volume_v1';
const GUARD_PIN_KEY = 'eveil_guard_pin_v1';

type GuardedAction =
  | { kind: 'disable'; alarmId: string }
  | { kind: 'delete'; alarmId: string }
  | { kind: 'deleteMany'; alarmIds: string[] }
  | { kind: 'cancelSnooze'; alarmId: string }
  | { kind: 'save'; alarmId: string; saved: Alarm };

function loadJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export default function App() {
  const [activeTab, setActiveTab] = useState<AppTab>('alarms');
  const [themeMode, setThemeMode] = useState<ThemeMode>(() =>
    loadJson<ThemeMode>(THEME_KEY, 'system')
  );
  const [accentPalette, setAccentPalette] = useState<AccentPaletteId>(() =>
    loadJson<AccentPaletteId>(ACCENT_KEY, 'vermillon')
  );
  const [alarms, setAlarms] = useState<Alarm[]>(() => loadJson<Alarm[]>(ALARMS_KEY, DEFAULT_ALARMS));
  const alarmsRef = useRef<Alarm[]>(alarms);
  alarmsRef.current = alarms;
  const [sleepLogs, setSleepLogs] = useState<SleepLogEntry[]>(() => {
    const raw = loadJson<SleepLogEntry[]>(LOGS_KEY, DEFAULT_SLEEP_LOGS);
    const { kept } = partitionCurrentWeekLogs(raw);
    return kept;
  });
  const [defaultRingtone, setDefaultRingtone] = useState<RingtoneId>(() =>
    loadJson<RingtoneId>(DEFAULT_RINGTONE_KEY, 'aube-carillon')
  );
  const [randomExcluded, setRandomExcluded] = useState<string[]>(() => {
    const saved = loadJson<unknown>(RANDOM_EXCLUDED_KEY, []);
    const list = Array.isArray(saved)
      ? saved.filter((id): id is string => CONCRETE_RINGTONE_IDS.some((c) => c === id))
      : [];
    // Au moins une sonnerie doit rester dans le tirage.
    return list.length >= CONCRETE_RINGTONE_IDS.length ? [] : list;
  });
  const [antiCheat, setAntiCheat] = useState<AntiCheatConfig>(() =>
    loadJson<AntiCheatConfig>(ANTICHEAT_KEY, {
      preventVolumeDown: true,
      preventAppExit: true,
    })
  );

  const [alarmVolume, setAlarmVolume] = useState<number>(() => {
    const v = loadJson<number>(ALARM_VOLUME_KEY, 0.85);
    return typeof v === 'number' && v >= 0.2 && v <= 1 ? v : 0.85;
  });

  const [now, setNow] = useState<Date>(() => new Date());

  // Alarm protection: last real ring (persisted, so the lock holds after the app is closed)
  const [lastRingAt, setLastRingAt] = useState<number | null>(() =>
    loadJson<number | null>(LAST_RING_KEY, null)
  );
  const [lockWindowMin, setLockWindowMin] = useState<number>(() =>
    loadJson<number>(LOCK_WINDOW_KEY, DEFAULT_LOCK_WINDOW_MIN)
  );
  // Code that unlocks a protected alarm (2 to 6 digits), null until chosen
  const [guardPin, setGuardPin] = useState<string | null>(() =>
    loadJson<string | null>(GUARD_PIN_KEY, null)
  );
  const [guardPrompt, setGuardPrompt] = useState<
    { mode: 'locked' | 'challenge'; action: GuardedAction; label: string } | null
  >(null);
  const [editingAlarm, setEditingAlarm] = useState<{ alarm: Alarm; isNew: boolean } | null>(null);
  const [alarmsView, setAlarmsView] = useState<'compact' | 'all'>(() =>
    localStorage.getItem('eveil_alarms_view_v1') === 'all' ? 'all' : 'compact'
  );
  const [openHours, setOpenHours] = useState<string[]>([]);
  useEffect(() => {
    try {
      localStorage.setItem('eveil_alarms_view_v1', alarmsView);
    } catch {
      /* stockage indisponible */
    }
  }, [alarmsView]);
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedAlarmIds, setSelectedAlarmIds] = useState<string[]>([]);

  // Active ringing alarm state
  const [ringingState, setRingingState] = useState<{
    alarm: Alarm;
    snoozeCount: number;
    isTest: boolean;
  } | null>(null);
  const [ringMuted, setRingMuted] = useState(false);

  // Snooze & Wake-Up Check state (persisted so maxSnoozes & pending checks survive app restarts)
  const [activeSnooze, setActiveSnooze] = useState<ActiveSnooze | null>(() => {
    const stored = loadJson<ActiveSnooze | null>(ACTIVE_SNOOZE_KEY, null);
    if (!stored || stored.resumeAt < Date.now() - 2 * 60 * 60_000) return null;
    return stored;
  });
  const activeSnoozeRef = useRef<ActiveSnooze | null>(null);
  activeSnoozeRef.current = activeSnooze;
  const [pendingCheck, setPendingCheck] = useState<PendingWakeUpCheck | null>(() => {
    const stored = loadJson<PendingWakeUpCheck | null>(PENDING_CHECK_KEY, null);
    if (!stored || stored.checkAt < Date.now() - 30 * 60_000) return null;
    return stored;
  });
  const pendingCheckRef = useRef<PendingWakeUpCheck | null>(null);
  pendingCheckRef.current = pendingCheck;
  const [wakeCheckModal, setWakeCheckModal] = useState<{
    check: PendingWakeUpCheck;
    secondsLeft: number;
  } | null>(null);

  // Active sleep tracking session (persisted across app restarts & overnight screen-off)
  const [sleepSession, setSleepSession] = useState<ActiveSleepSession | null>(() => {
    const stored = loadJson<ActiveSleepSession | null>(ACTIVE_SLEEP_KEY, null);
    const nativeSnap = getNativeSleepMonitor();
    if (nativeSnap && nativeSnap.running && nativeSnap.startedAt > 0) {
      return {
        startedAt: stored?.startedAt ?? nativeSnap.startedAt,
        targetWakeTime: stored?.targetWakeTime ?? null,
        ambientSound: stored?.ambientSound ?? null,
        micMonitoring: stored?.micMonitoring ?? nativeSnap.micEnabled,
        soundPeaks: Math.max(stored?.soundPeaks ?? 0, nativeSnap.soundPeaks ?? 0),
        soundEvents:
          nativeSnap.soundEvents && nativeSnap.soundEvents.length > 0
            ? nativeSnap.soundEvents
            : (stored?.soundEvents ?? []),
        audioClips:
          nativeSnap.audioClips && nativeSnap.audioClips.length > 0
            ? nativeSnap.audioClips
            : (stored?.audioClips ?? []),
      };
    }
    return stored;
  });
  const [nativeMicLevel, setNativeMicLevel] = useState(0);
  const [nativeMicActive, setNativeMicActive] = useState(false);

  // Android APK auto-update status + web preview fallback settings
  const [updateStatus, setUpdateStatus] = useState<AndroidUpdateStatus | null>(() =>
    getAndroidUpdateStatus()
  );
  const [webUpdateCfg, setWebUpdateCfg] = useState<{ enabled: boolean; repo: string }>(() =>
    loadJson<{ enabled: boolean; repo: string }>(WEB_UPDATE_KEY, {
      enabled: true,
      repo: '',
    })
  );

  // Toast notice (quiet inline feedback)
  const [notice, setNotice] = useState<string | null>(null);

  const lastTriggeredStampRef = useRef<string>('');
  const recentlyFiredRef = useRef<Record<string, number>>({});
  const sleepSessionRef = useRef<ActiveSleepSession | null>(null);
  sleepSessionRef.current = sleepSession;
  const nativeMicActiveRef = useRef<boolean>(false);
  nativeMicActiveRef.current = nativeMicActive;
  const muteRestoreTimerRef = useRef<number | null>(null);

  // Sync theme mode (Clair / Sombre / Auto) & chosen harmonized color palette with OS & Android system bars
  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)');

    const applyTheme = () => {
      const isDark = themeMode === 'dark' || (themeMode === 'system' && media.matches);
      const root = document.documentElement;
      root.classList.toggle('dark', isDark);

      const tone = resolvePaletteTone(accentPalette, isDark);
      const accentHex =
        accentPalette === 'vermillon' && themeMode === 'system'
          ? (getAndroidSystemAccent(isDark) ?? tone.accent)
          : tone.accent;

      // Update browser/PWA theme-color meta tag to match harmonized canvas
      const metaTheme = document.querySelector('meta[name="theme-color"]');
      if (metaTheme) {
        metaTheme.setAttribute('content', tone.canvas);
      }

      // Sync Android status/nav bars & apply harmonized palette variables
      syncAndroidSystemBars(isDark);
      root.style.setProperty('--bg-canvas', tone.canvas);
      root.style.setProperty('--bg-subtle', tone.subtle);
      root.style.setProperty('--accent', accentHex);
      root.style.setProperty('--accent-soft', tone.accentSoft);
      root.style.setProperty('--accent-border', tone.accentBorder);
    };

    applyTheme();
    try {
      localStorage.setItem(THEME_KEY, JSON.stringify(themeMode));
      localStorage.setItem(ACCENT_KEY, JSON.stringify(accentPalette));
    } catch {
      // Ignore storage quota errors
    }

    if (themeMode === 'system') {
      media.addEventListener('change', applyTheme);
      return () => media.removeEventListener('change', applyTheme);
    }
  }, [themeMode, accentPalette]);

  useEffect(() => {
    try {
      localStorage.setItem(ALARMS_KEY, JSON.stringify(alarms));
    } catch {
      // Ignore
    }
  }, [alarms]);

  useEffect(() => {
    try {
      localStorage.setItem(LAST_RING_KEY, JSON.stringify(lastRingAt));
      localStorage.setItem(LOCK_WINDOW_KEY, JSON.stringify(lockWindowMin));
      localStorage.setItem(GUARD_PIN_KEY, JSON.stringify(guardPin));
    } catch {
      // Ignore
    }
  }, [lastRingAt, lockWindowMin, guardPin]);

  useEffect(() => {
    try {
      localStorage.setItem(ALARM_VOLUME_KEY, JSON.stringify(alarmVolume));
    } catch {
      // Ignore
    }
  }, [alarmVolume]);

  useEffect(() => {
    try {
      localStorage.setItem(LOGS_KEY, JSON.stringify(sleepLogs));
    } catch {
      // Ignore
    }
  }, [sleepLogs]);

  useEffect(() => {
    try {
      localStorage.setItem(DEFAULT_RINGTONE_KEY, JSON.stringify(defaultRingtone));
    } catch {
      // Ignore
    }
  }, [defaultRingtone]);

  useEffect(() => {
    try {
      localStorage.setItem(RANDOM_EXCLUDED_KEY, JSON.stringify(randomExcluded));
    } catch {
      // Ignore
    }
    setRandomExclusions(randomExcluded);
    syncRandomExclusionsWithAndroid(randomExcluded);
  }, [randomExcluded]);

  useEffect(() => {
    try {
      localStorage.setItem(ANTICHEAT_KEY, JSON.stringify(antiCheat));
    } catch {
      // Ignore
    }
    syncAntiCheatWithAndroid(antiCheat);
  }, [antiCheat]);

  // Persist active snooze & pending wake-up check across WebView/app restarts
  useEffect(() => {
    try {
      if (activeSnooze) {
        localStorage.setItem(ACTIVE_SNOOZE_KEY, JSON.stringify(activeSnooze));
      } else {
        localStorage.removeItem(ACTIVE_SNOOZE_KEY);
      }
      if (pendingCheck) {
        localStorage.setItem(PENDING_CHECK_KEY, JSON.stringify(pendingCheck));
      } else {
        localStorage.removeItem(PENDING_CHECK_KEY);
      }
    } catch {
      // Ignore
    }
  }, [activeSnooze, pendingCheck]);

  // Sync alarms, snooze, and wake-up check with native Android AlarmManager whenever state changes
  const syncFailureRef = useRef(0);
  useEffect(() => {
    const failed = syncAlarmsWithAndroid(
      alarms,
      activeSnooze ? { alarmId: activeSnooze.alarmId, resumeAt: activeSnooze.resumeAt } : null,
      pendingCheck,
      recentlyFiredRef.current
    );
    if (failed > 0 && failed !== syncFailureRef.current) {
      showNotice(
        `${failed} réveil${failed > 1 ? 's' : ''} n’${failed > 1 ? 'ont' : 'a'} pas pu être programmé${failed > 1 ? 's' : ''} : Android limite le nombre de réveils actifs (environ 500). Désactivez ou supprimez des réveils.`
      );
    }
    syncFailureRef.current = failed;
  }, [alarms, activeSnooze, pendingCheck, ringingState]);

  // Resync alarms (and restore mic capture if Android 14/15 downgraded it in background) on foreground return
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return;
      syncAlarmsWithAndroid(
        alarmsRef.current,
        activeSnoozeRef.current
          ? { alarmId: activeSnoozeRef.current.alarmId, resumeAt: activeSnoozeRef.current.resumeAt }
          : null,
        pendingCheckRef.current,
        recentlyFiredRef.current
      );
      if (
        isAndroidApk() &&
        sleepSessionRef.current?.micMonitoring &&
        !nativeMicActiveRef.current &&
        getAndroidPermissions()?.microphone
      ) {
        startNativeSleepMonitor(sleepSessionRef.current.startedAt, true);
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, []);

  // Prompt missing Android overlay/exact-alarm/battery/full-screen permissions on first APK launch via Options tab
  useEffect(() => {
    if (!isAndroidApk()) return;
    const status = getAndroidPermissions();
    if (
      status &&
      (!status.overlay ||
        !status.exactAlarm ||
        !status.battery ||
        status.fullScreenIntent === false)
    ) {
      if (!localStorage.getItem('eveil_android_onboarded_v1')) {
        localStorage.setItem('eveil_android_onboarded_v1', '1');
        setActiveTab('options');
      }
    }
  }, []);

  // Listen for live GitHub APK auto-update events emitted by Android MainActivity
  useEffect(() => {
    if (!isAndroidApk()) return;
    const onUpdateStatus = (ev: Event) => {
      const detail = (ev as CustomEvent<AndroidUpdateStatus>).detail;
      if (detail) setUpdateStatus(detail);
    };
    const refresh = () => {
      const latest = getAndroidUpdateStatus();
      if (latest) setUpdateStatus(latest);
    };
    window.addEventListener('eveil-update-status', onUpdateStatus);
    window.addEventListener('focus', refresh);
    return () => {
      window.removeEventListener('eveil-update-status', onUpdateStatus);
      window.removeEventListener('focus', refresh);
    };
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(WEB_UPDATE_KEY, JSON.stringify(webUpdateCfg));
    } catch {
      // Ignore
    }
  }, [webUpdateCfg]);

  // Persist active sleep session so it is never lost across screen locks, tab switches, or WebView reloads
  useEffect(() => {
    try {
      if (sleepSession) {
        localStorage.setItem(ACTIVE_SLEEP_KEY, JSON.stringify(sleepSession));
      } else {
        localStorage.removeItem(ACTIVE_SLEEP_KEY);
      }
    } catch {
      // Ignore
    }
  }, [sleepSession]);

  // Automatic Monday purge: keep only Monday -> Sunday recordings, delete previous week on Monday
  useEffect(() => {
    const runWeeklyPurge = () => {
      purgeExpiredSleepClips();
      setSleepLogs((prev) => {
        const { kept, expired } = partitionCurrentWeekLogs(prev);
        if (expired.length === 0) return prev;
        expired.forEach((log) => {
          log.audioClips?.forEach((c) => {
            if (c.relativePath) deleteNativeSleepClip(c.relativePath);
          });
        });
        return kept;
      });
    };
    runWeeklyPurge();
    const interval = window.setInterval(runWeeklyPurge, 60 * 60_000);
    window.addEventListener('focus', runWeeklyPurge);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener('focus', runWeeklyPurge);
    };
  }, []);

  // Sync live microphone amplitude, peaks & recorded WAV clips from native Android SleepMonitorService
  useEffect(() => {
    if (!isAndroidApk()) return;
    const applySnapshot = (snap: NativeSleepMonitorSnapshot | null) => {
      if (!snap) return;
      setNativeMicLevel(snap.level ?? 0);
      setNativeMicActive(Boolean(snap.micActive));
      if (snap.running && snap.startedAt > 0) {
        setSleepSession((prev) => {
          if (!prev) {
            return {
              startedAt: snap.startedAt,
              targetWakeTime: null,
              ambientSound: null,
              micMonitoring: snap.micEnabled,
              soundPeaks: snap.soundPeaks ?? 0,
              soundEvents: snap.soundEvents ?? [],
              audioClips: snap.audioClips ?? [],
            };
          }
          const nextPeaks = Math.max(prev.soundPeaks, snap.soundPeaks ?? 0);
          const nextEvents =
            snap.soundEvents && snap.soundEvents.length > 0
              ? snap.soundEvents
              : (prev.soundEvents ?? []);
          const savedMap = new Map(
            (prev.audioClips ?? []).map((c) => [c.id, { savedToPhone: c.savedToPhone, savedLocation: c.savedLocation }])
          );
          const nextClips: SleepAudioClip[] =
            snap.audioClips && snap.audioClips.length > 0
              ? snap.audioClips.map((c) => ({
                  ...c,
                  savedToPhone: c.savedToPhone || savedMap.get(c.id)?.savedToPhone,
                  savedLocation: c.savedLocation || savedMap.get(c.id)?.savedLocation,
                }))
              : (prev.audioClips ?? []);

          if (
            nextPeaks === prev.soundPeaks &&
            nextEvents.length === (prev.soundEvents?.length ?? 0) &&
            nextClips.length === (prev.audioClips?.length ?? 0)
          ) {
            return prev;
          }
          return {
            ...prev,
            soundPeaks: nextPeaks,
            soundEvents: nextEvents,
            audioClips: nextClips,
          };
        });
      }
    };
    const onNativeUpdate = (ev: Event) => {
      applySnapshot((ev as CustomEvent<NativeSleepMonitorSnapshot>).detail);
    };
    const onFocusSync = () => {
      applySnapshot(getNativeSleepMonitor());
    };
    onFocusSync();
    window.addEventListener('eveil-sleep-monitor-update', onNativeUpdate);
    window.addEventListener('focus', onFocusSync);
    return () => {
      window.removeEventListener('eveil-sleep-monitor-update', onNativeUpdate);
      window.removeEventListener('focus', onFocusSync);
    };
  }, []);

  // Allow native Android notification taps to open a specific tab (e.g., 'tracking' or 'alarms')
  useEffect(() => {
    window.__eveilNativeOpenTab = (tab: string) => {
      if (
        tab === 'alarms' ||
        tab === 'missions' ||
        tab === 'tracking' ||
        tab === 'sounds' ||
        tab === 'options'
      ) {
        setActiveTab(tab);
      }
    };
    return () => {
      delete window.__eveilNativeOpenTab;
    };
  }, []);

  // Receive background alarm trigger from Android MainActivity over lock screen / other apps
  useEffect(() => {
    window.__eveilNativeTriggerAlarm = (alarmId: string) => {
      const target = alarms.find((a) => a.id === alarmId) ?? alarms[0];
      if (!target) return;
      const firedNow = Date.now();
      recentlyFiredRef.current[target.id] = firedNow;
      // Empêche le minuteur JS de redéclencher à :00 si Android a sonné quelques ms en avance
      const stampDate = new Date(firedNow + 5_000);
      lastTriggeredStampRef.current = `${stampDate.toDateString()}-${target.time}`;

      let preservedSnoozeCount = 0;
      if (activeSnoozeRef.current && activeSnoozeRef.current.alarmId === target.id) {
        preservedSnoozeCount = activeSnoozeRef.current.snoozeCount;
        setActiveSnooze(null);
      }

      if (target.days.length === 0) {
        setAlarms((prev) =>
          prev.map((a) => (a.id === target.id ? { ...a, enabled: false } : a))
        );
      }
      setLastRingAt(firedNow);
      setRingingState({ alarm: target, snoozeCount: preservedSnoozeCount, isTest: false });
      setRingMuted(false);
    };

    window.__eveilNativeTriggerWakeCheck = (alarmId: string) => {
      const stored = pendingCheckRef.current;
      const target = alarms.find((a) => a.id === alarmId);
      const check: PendingWakeUpCheck | null =
        stored && stored.alarmId === alarmId
          ? stored
          : target
            ? {
                alarmId: target.id,
                alarmLabel: target.label,
                checkAt: Date.now(),
                ringtone: target.ringtone,
                volume: target.volume,
              }
            : null;
      if (!check) return;
      setPendingCheck(null);
      setWakeCheckModal({ check, secondsLeft: 60 });
    };

    return () => {
      delete window.__eveilNativeTriggerAlarm;
      delete window.__eveilNativeTriggerWakeCheck;
    };
  }, [alarms]);

  const showNotice = (text: string) => {
    setNotice(text);
    window.setTimeout(() => {
      setNotice((curr) => (curr === text ? null : curr));
    }, 4000);
  };

  const launchAlarm = (alarm: Alarm, snoozeCount = 0, isTest = false) => {
    soundEngine.stopAmbient();
    setRingMuted(false);
    if (!isTest) {
      recentlyFiredRef.current[alarm.id] = Date.now();
    }
    soundEngine.startRingtone(alarm.ringtone, {
      alarmId: alarm.id,
      volume: alarm.volume,
      crescendo: alarm.crescendo,
      vibrate: true,
      watchVibration: alarm.watchVibration ?? true,
      label: alarm.label,
      isActiveAlarm: true,
    });
    if (!isTest) setLastRingAt(Date.now());
    setRingingState({ alarm, snoozeCount, isTest });
  };

  // Master 1-second horological clock & scheduler
  useEffect(() => {
    const tick = () => {
      const current = new Date();
      setNow(current);

      // 1. Check active snooze expiry
      if (activeSnooze && !ringingState && current.getTime() >= activeSnooze.resumeAt) {
        const targetAlarm = alarms.find((a) => a.id === activeSnooze.alarmId);
        setActiveSnooze(null);
        if (targetAlarm) {
          launchAlarm(targetAlarm, activeSnooze.snoozeCount, false);
        }
        return;
      }

      // 2. Check pending Wake-Up Check trigger
      if (pendingCheck && !wakeCheckModal && !ringingState && current.getTime() >= pendingCheck.checkAt) {
        const triggered = pendingCheck;
        setPendingCheck(null);
        soundEngine.playCheckChime();
        setWakeCheckModal({ check: triggered, secondsLeft: 60 });
        return;
      }

      // 3. Check scheduled recurring & one-time alarms at second 0
      const hhmm = `${current.getHours().toString().padStart(2, '0')}:${current
        .getMinutes()
        .toString()
        .padStart(2, '0')}`;
      const minuteStamp = `${current.toDateString()}-${hhmm}`;

      if (!ringingState && current.getSeconds() <= 1 && minuteStamp !== lastTriggeredStampRef.current) {
        const today = current.getDay();
        const due = alarms.find(
          (a) =>
            a.enabled &&
            a.time === hhmm &&
            (a.days.length === 0 || a.days.includes(today as 0 | 1 | 2 | 3 | 4 | 5 | 6))
        );
        if (due) {
          lastTriggeredStampRef.current = minuteStamp;
          if (due.days.length === 0) {
            setAlarms((prev) =>
              prev.map((a) => (a.id === due.id ? { ...a, enabled: false } : a))
            );
          }
          launchAlarm(due, 0, false);
        }
      }
    };

    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, [alarms, activeSnooze, pendingCheck, wakeCheckModal, ringingState]);

  // Wake-Up Check 60-second countdown
  useEffect(() => {
    if (!wakeCheckModal) return;
    if (wakeCheckModal.secondsLeft <= 0) {
      const target = alarms.find((a) => a.id === wakeCheckModal.check.alarmId);
      setWakeCheckModal(null);
      if (target) {
        launchAlarm(target, 0, false);
      }
      return;
    }
    const t = window.setTimeout(() => {
      setWakeCheckModal((prev) =>
        prev ? { ...prev, secondsLeft: prev.secondsLeft - 1 } : null
      );
    }, 1000);
    return () => window.clearTimeout(t);
  }, [wakeCheckModal, alarms]);

  // Next active alarm calculation
  const nextAlarmInfo = useMemo(() => {
    let earliest: { alarm: Alarm; date: Date } | null = null;
    for (const alarm of alarms) {
      const d = getNextOccurrence(alarm, now);
      if (d && (!earliest || d.getTime() < earliest.date.getTime())) {
        earliest = { alarm, date: d };
      }
    }
    return earliest;
  }, [alarms, now]);

  const sortedAlarms = useMemo(
    () => [...alarms].sort((a, b) => a.time.localeCompare(b.time)),
    [alarms]
  );

  // Handlers
  const openNewAlarm = () => {
    const suggested: Alarm = {
      id: `alarm-${Date.now()}`,
      time: '07:00',
      label: 'Réveil',
      enabled: true,
      days: [1, 2, 3, 4, 5],
      mission: 'math',
      difficulty: 'medium',
      ringtone: defaultRingtone,
      volume: alarmVolume,
      crescendo: true,
      snoozeMinutes: 5,
      maxSnoozes: 2,
      wakeUpCheck: true,
      wakeUpCheckDelayMin: 3,
      watchVibration: true,
    };
    setEditingAlarm({ alarm: suggested, isNew: true });
  };

  const createQuickOneMinAlarm = () => {
    const target = new Date(Date.now() + 62_000);
    const hhmm = `${target.getHours().toString().padStart(2, '0')}:${target
      .getMinutes()
      .toString()
      .padStart(2, '0')}`;
    const quick: Alarm = {
      id: `alarm-${Date.now()}`,
      time: hhmm,
      label: 'Alarme rapide (+1 min)',
      enabled: true,
      days: [],
      mission: 'math',
      difficulty: 'easy',
      ringtone: defaultRingtone,
      volume: alarmVolume,
      crescendo: true,
      snoozeMinutes: 3,
      maxSnoozes: 1,
      wakeUpCheck: false,
      wakeUpCheckDelayMin: 1,
    };
    setAlarms((prev) => [...prev, quick]);
    showNotice(`Alarme rapide programmée pour ${hhmm}.`);
  };

  // A ring takes over: drop any pending protection prompt so it can't apply afterwards
  useEffect(() => {
    if (ringingState) setGuardPrompt(null);
  }, [ringingState]);

  // Reset or prune alarm bulk-selection when leaving the Alarms tab or when alarms change
  useEffect(() => {
    if (activeTab !== 'alarms' || alarms.length === 0) {
      setSelectionMode(false);
      setSelectedAlarmIds([]);
      return;
    }
    const validIds = new Set(alarms.map((a) => a.id));
    setSelectedAlarmIds((prev) => {
      const next = prev.filter((id) => validIds.has(id));
      return next.length === prev.length ? prev : next;
    });
  }, [activeTab, alarms]);

  const guardContext = {
    now,
    lastRingAt,
    ringing: ringingState !== null && !ringingState.isTest,
    lockWindowMin,
    snooze: activeSnooze ? { alarmId: activeSnooze.alarmId, resumeAt: activeSnooze.resumeAt } : null,
  };

  /** Runs the action now, or asks for the PIN code (chain lock or less than 12 h before). */
  const runGuarded = (alarm: Alarm, action: GuardedAction) => {
    const { level } = getAlarmGuard(alarm, { ...guardContext, now: new Date() });
    if (level === 'free') {
      applyGuardedAction(action);
      return;
    }
    setGuardPrompt({ mode: level, action, label: `${alarm.time} · ${alarm.label}` });
  };

  const applyGuardedAction = (action: GuardedAction) => {
    if (action.kind === 'disable') {
      setAlarms((prev) => prev.map((a) => (a.id === action.alarmId ? { ...a, enabled: false } : a)));
    } else if (action.kind === 'delete') {
      applyDeleteAlarm(action.alarmId);
    } else if (action.kind === 'deleteMany') {
      applyDeleteManyAlarms(action.alarmIds);
    } else if (action.kind === 'cancelSnooze') {
      setActiveSnooze((curr) => (curr && curr.alarmId === action.alarmId ? null : curr));
      showNotice('Rappel annulé.');
    } else {
      applySaveAlarm(action.saved);
    }
  };

  const handleSaveAlarm = (saved: Alarm) => {
    const existing = alarms.find((a) => a.id === saved.id);
    if (existing && isWeakeningEdit(existing, saved)) {
      runGuarded(existing, { kind: 'save', alarmId: saved.id, saved });
      return;
    }
    applySaveAlarm(saved);
  };

  const applySaveAlarm = (saved: Alarm) => {
    setAlarms((prev) => {
      const exists = prev.some((a) => a.id === saved.id);
      if (exists) {
        return prev.map((a) => (a.id === saved.id ? saved : a));
      }
      return [...prev, saved];
    });
    setEditingAlarm(null);
    showNotice(`Alarme « ${saved.label} » enregistrée à ${saved.time}.`);
  };

  /** Ajout rapide : une série de nouveaux réveils (aucun n'existe encore, pas de PIN requis). */
  const handleSaveManyAlarms = (created: Alarm[]) => {
    if (created.length === 0) return;
    setAlarms((prev) => [...prev, ...created]);
    setEditingAlarm(null);
    showNotice(
      `${created.length} réveils créés de ${created[0].time} à ${created[created.length - 1].time}.`
    );
  };

  const handleDeleteAlarm = (id: string) => {
    const existing = alarms.find((a) => a.id === id);
    if (existing) {
      runGuarded(existing, { kind: 'delete', alarmId: id });
      return;
    }
    applyDeleteAlarm(id);
  };

  const applyDeleteAlarm = (id: string) => {
    setAlarms((prev) => prev.filter((a) => a.id !== id));
    setActiveSnooze((curr) => (curr && curr.alarmId === id ? null : curr));
    setPendingCheck((curr) => (curr && curr.alarmId === id ? null : curr));
    setEditingAlarm(null);
    showNotice('Alarme supprimée.');
  };

  const exitSelectionMode = () => {
    setSelectionMode(false);
    setSelectedAlarmIds([]);
  };

  const toggleSelectAlarm = (id: string) => {
    setSelectedAlarmIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const toggleSelectAllAlarms = () => {
    setSelectedAlarmIds((prev) =>
      prev.length === alarms.length ? [] : alarms.map((a) => a.id)
    );
  };

  const applyDeleteManyAlarms = (ids: string[]) => {
    const idSet = new Set(ids);
    const count = alarmsRef.current.filter((a) => idSet.has(a.id)).length;
    setAlarms((prev) => prev.filter((a) => !idSet.has(a.id)));
    setActiveSnooze((curr) => (curr && idSet.has(curr.alarmId) ? null : curr));
    setPendingCheck((curr) => (curr && idSet.has(curr.alarmId) ? null : curr));
    setEditingAlarm((curr) => (curr && idSet.has(curr.alarm.id) ? null : curr));
    setSelectionMode(false);
    setSelectedAlarmIds([]);
    if (count > 0) {
      showNotice(count === 1 ? 'Alarme supprimée.' : `${count} alarmes supprimées.`);
    }
  };

  const handleDeleteSelectedAlarms = () => {
    if (selectedAlarmIds.length === 0) return;
    const idSet = new Set(selectedAlarmIds);
    const targets = alarms.filter((a) => idSet.has(a.id));
    if (targets.length === 0) {
      exitSelectionMode();
      return;
    }

    const ctxNow = { ...guardContext, now: new Date() };
    let strictestMode: 'free' | 'challenge' | 'locked' = 'free';
    for (const alarm of targets) {
      const { level } = getAlarmGuard(alarm, ctxNow);
      if (level === 'locked') {
        strictestMode = 'locked';
        break;
      }
      if (level === 'challenge') {
        strictestMode = 'challenge';
      }
    }

    const targetIds = targets.map((a) => a.id);
    if (strictestMode === 'free') {
      applyDeleteManyAlarms(targetIds);
      return;
    }

    setGuardPrompt({
      mode: strictestMode,
      action: { kind: 'deleteMany', alarmIds: targetIds },
      label:
        targets.length === 1
          ? `${targets[0].time} · ${targets[0].label}`
          : `${targets.length} alarmes sélectionnées`,
    });
  };

  const toggleAlarmEnabled = (id: string) => {
    const existing = alarms.find((a) => a.id === id);
    if (!existing) return;
    if (existing.enabled) {
      runGuarded(existing, { kind: 'disable', alarmId: id });
      return;
    }
    setAlarms((prev) => prev.map((a) => (a.id === id ? { ...a, enabled: true } : a)));
  };

  const handleDismissAlarm = (solveSeconds: number) => {
    if (!ringingState) return;
    if (muteRestoreTimerRef.current !== null) {
      window.clearTimeout(muteRestoreTimerRef.current);
      muteRestoreTimerRef.current = null;
    }
    soundEngine.stopRingtone();
    const { alarm, snoozeCount, isTest } = ringingState;
    setRingingState(null);
    setRingMuted(false);

    // Log wake-up into sleep tracking history if a real sleep session was running or real alarm
    if (sleepSession) {
      const nativeSnap = getNativeSleepMonitor();
      const finalPeaks = Math.max(sleepSession.soundPeaks, nativeSnap?.soundPeaks ?? 0);
      const finalEvents =
        nativeSnap?.soundEvents && nativeSnap.soundEvents.length > 0
          ? nativeSnap.soundEvents
          : (sleepSession.soundEvents ?? []);
      const finalClips =
        nativeSnap?.audioClips && nativeSnap.audioClips.length > 0
          ? nativeSnap.audioClips
          : (sleepSession.audioClips ?? []);
      stopNativeSleepMonitor();
      setNativeMicLevel(0);
      setNativeMicActive(false);

      const start = new Date(sleepSession.startedAt);
      const end = new Date();
      const durationMinutes = Math.max(1, Math.round((end.getTime() - start.getTime()) / 60_000));
      const newLog: SleepLogEntry = {
        id: `log-${Date.now()}`,
        date: end.toISOString().slice(0, 10),
        weekKey: getMondayWeekKey(end),
        bedtime: start.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }),
        wakeTime: end.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }),
        durationMinutes,
        quality: snoozeCount === 0 ? 'reposé' : 'correct',
        missionUsed: alarm.mission,
        missionSolveSeconds: solveSeconds,
        snoozeCount,
        soundPeaks: finalPeaks,
        soundEvents: finalEvents,
        audioClips: finalClips,
      };
      setSleepLogs((prev) => [newLog, ...prev]);
      setSleepSession(null);
    } else if (!isTest) {
      const end = new Date();
      const approxBed = new Date(end.getTime() - 450 * 60_000);
      const newLog: SleepLogEntry = {
        id: `log-${Date.now()}`,
        date: end.toISOString().slice(0, 10),
        weekKey: getMondayWeekKey(end),
        bedtime: approxBed.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }),
        wakeTime: end.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }),
        durationMinutes: 450,
        quality: snoozeCount === 0 ? 'reposé' : 'correct',
        missionUsed: alarm.mission,
        missionSolveSeconds: solveSeconds,
        snoozeCount,
        soundPeaks: 0,
        audioClips: [],
      };
      setSleepLogs((prev) => [newLog, ...prev]);
    }

    // Arm Wake-Up Check if configured
    if (alarm.wakeUpCheck) {
      const delayMs = alarm.wakeUpCheckDelayMin * 60_000;
      setPendingCheck({
        alarmId: alarm.id,
        alarmLabel: alarm.label,
        checkAt: Date.now() + delayMs,
        ringtone: alarm.ringtone,
        volume: alarm.volume,
      });
      showNotice(
        `Défi réussi en ${solveSeconds} s. Vérification de réveil armée dans ${alarm.wakeUpCheckDelayMin} min.`
      );
    } else {
      showNotice(`Alarme arrêtée après ${solveSeconds} s.`);
    }
  };

  const handleSnoozeAlarm = () => {
    if (!ringingState) return;
    if (muteRestoreTimerRef.current !== null) {
      window.clearTimeout(muteRestoreTimerRef.current);
      muteRestoreTimerRef.current = null;
    }
    soundEngine.stopRingtone();
    const { alarm, snoozeCount } = ringingState;
    setRingingState(null);
    setRingMuted(false);

    const nextSnoozeCount = snoozeCount + 1;
    const resumeAt = Date.now() + alarm.snoozeMinutes * 60_000;
    setActiveSnooze({
      alarmId: alarm.id,
      alarmLabel: alarm.label,
      resumeAt,
      snoozeCount: nextSnoozeCount,
    });
    showNotice(`Rappel programmé dans ${alarm.snoozeMinutes} min.`);
  };

  const handleToggleTempMute = () => {
    if (!ringingState || antiCheat.preventVolumeDown) return;
    if (ringMuted) {
      if (muteRestoreTimerRef.current !== null) {
        window.clearTimeout(muteRestoreTimerRef.current);
        muteRestoreTimerRef.current = null;
      }
      soundEngine.startRingtone(ringingState.alarm.ringtone, {
        alarmId: ringingState.alarm.id,
        volume: ringingState.alarm.volume,
        crescendo: false,
        vibrate: true,
        watchVibration: ringingState.alarm.watchVibration ?? true,
        label: ringingState.alarm.label,
        isActiveAlarm: true,
        reuseRandomPick: true,
      });
      setRingMuted(false);
    } else {
      soundEngine.stopRingtone();
      setRingMuted(true);
      muteRestoreTimerRef.current = window.setTimeout(() => {
        setRingMuted(false);
        soundEngine.startRingtone(ringingState.alarm.ringtone, {
          alarmId: ringingState.alarm.id,
          volume: ringingState.alarm.volume,
          crescendo: false,
          vibrate: true,
          watchVibration: ringingState.alarm.watchVibration ?? true,
          label: ringingState.alarm.label,
          isActiveAlarm: true,
          reuseRandomPick: true,
        });
      }, 10_000);
    }
  };

  // Sleep session handlers
  const handleStartSleepSession = (ambient: AmbientSoundId | null, micEnabled: boolean) => {
    const startedAt = Date.now();
    setSleepSession({
      startedAt,
      targetWakeTime: nextAlarmInfo?.alarm.time ?? null,
      ambientSound: ambient,
      micMonitoring: micEnabled,
      soundPeaks: 0,
      soundEvents: [],
      audioClips: [],
    });
    startNativeSleepMonitor(startedAt, micEnabled);
    showNotice('Mode suivi nocturne démarré.');
  };

  const handleEndSleepSession = (quality: SleepLogEntry['quality']) => {
    if (!sleepSession) return;
    const nativeSnap = getNativeSleepMonitor();
    const finalPeaks = Math.max(sleepSession.soundPeaks, nativeSnap?.soundPeaks ?? 0);
    const finalEvents: SoundPeakEvent[] =
      nativeSnap?.soundEvents && nativeSnap.soundEvents.length > 0
        ? nativeSnap.soundEvents
        : (sleepSession.soundEvents ?? []);
    const finalClips: SleepAudioClip[] =
      nativeSnap?.audioClips && nativeSnap.audioClips.length > 0
        ? nativeSnap.audioClips
        : (sleepSession.audioClips ?? []);
    stopNativeSleepMonitor();
    setNativeMicLevel(0);
    setNativeMicActive(false);

    const start = new Date(sleepSession.startedAt);
    const end = new Date();
    const durationMinutes = Math.max(1, Math.round((end.getTime() - start.getTime()) / 60_000));
    const entry: SleepLogEntry = {
      id: `log-${Date.now()}`,
      date: end.toISOString().slice(0, 10),
      weekKey: getMondayWeekKey(end),
      bedtime: start.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }),
      wakeTime: end.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }),
      durationMinutes,
      quality,
      missionUsed: 'none',
      missionSolveSeconds: 0,
      snoozeCount: 0,
      soundPeaks: finalPeaks,
      soundEvents: finalEvents,
      audioClips: finalClips,
    };
    setSleepLogs((prev) => [entry, ...prev]);
    setSleepSession(null);
    showNotice('Nuit et bande son enregistrées dans le suivi.');
  };

  const handleMarkClipsSaved = (
    logId: string | 'active',
    clipIds: string[],
    location: string
  ) => {
    const idSet = new Set(clipIds);
    if (logId === 'active') {
      setSleepSession((prev) =>
        prev
          ? {
              ...prev,
              audioClips: (prev.audioClips ?? []).map((c) =>
                idSet.has(c.id) ? { ...c, savedToPhone: true, savedLocation: location } : c
              ),
            }
          : null
      );
      return;
    }
    setSleepLogs((prev) =>
      prev.map((log) =>
        log.id === logId
          ? {
              ...log,
              audioClips: (log.audioClips ?? []).map((c) =>
                idSet.has(c.id) ? { ...c, savedToPhone: true, savedLocation: location } : c
              ),
            }
          : log
      )
    );
  };

  const handleExportHtml = () => {
    downloadStandaloneHtml(alarms, sleepLogs);
    showNotice('Fichier autonome eveil.html téléchargé.');
  };

  const navItems: { id: AppTab; label: string; icon: React.ReactNode }[] = [
    { id: 'alarms', label: 'Alarmes', icon: <AlarmClock className="w-5 h-5" /> },
    { id: 'missions', label: 'Défis', icon: <Brain className="w-5 h-5" /> },
    { id: 'tracking', label: 'Suivi', icon: <Moon className="w-5 h-5" /> },
    { id: 'sounds', label: 'Sonneries', icon: <Volume2 className="w-5 h-5" /> },
    { id: 'options', label: 'Options', icon: <SlidersHorizontal className="w-5 h-5" /> },
  ];

  return (
    <div className="min-h-screen flex flex-col bg-[var(--bg-canvas)] text-[#181816] dark:text-[#F4F3EF] transition-colors duration-200">
      {/* Top Bar Contract: Exactly 3 zones (Wordmark — 4 Nav Links — 1 Primary Action) */}
      <header className="sticky top-0 z-30 bg-[var(--bg-canvas)]/92 backdrop-blur-md border-b border-black/10 dark:border-white/10 transition-colors duration-200">
        <div className="max-w-6xl mx-auto px-5 sm:px-8 h-16 flex items-center justify-between gap-8">
          {/* Zone 1: Single-element Brand Wordmark */}
          <button
            type="button"
            onClick={() => setActiveTab('alarms')}
            className="font-display text-2xl font-bold tracking-tight whitespace-nowrap shrink-0"
          >
            Éveil<span className="text-[var(--accent)]">.</span>
          </button>

          {/* Zone 2: 5 clean single-line navigation links */}
          <nav
            aria-label="Navigation principale"
            className="hidden md:flex items-center gap-7 text-sm font-medium"
          >
            {navItems.map((item) => {
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className={`py-1 whitespace-nowrap shrink-0 border-b-2 transition-colors duration-150 ${
                    active
                      ? 'border-[var(--accent)] text-[var(--accent)]'
                      : 'border-transparent text-[#66645E] dark:text-[#9C9A92] hover:text-[#181816] dark:hover:text-[#F4F3EF]'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </nav>

          {/* Zone 3: Single Primary Action CTA (compact round + on mobile, labelled on desktop) */}
          <div className="shrink-0">
            <button
              type="button"
              onClick={openNewAlarm}
              aria-label="Nouvelle alarme"
              className="sm:hidden w-10 h-10 rounded-full bg-[var(--accent)] hover:opacity-90 text-[#FAF9F6] inline-flex items-center justify-center transition-opacity duration-150"
            >
              <Plus className="w-5 h-5" />
            </button>
            <button
              type="button"
              onClick={openNewAlarm}
              className="hidden sm:inline-flex min-h-[42px] px-4 rounded-md bg-[var(--accent)] hover:opacity-90 text-[#FAF9F6] text-sm font-medium items-center gap-1.5 whitespace-nowrap shrink-0 transition-opacity duration-150"
            >
              <Plus className="w-4 h-4" />
              Nouvelle alarme
            </button>
          </div>
        </div>
      </header>

      {/* Main Content Workspace */}
      <main className="flex-1 max-w-6xl w-full mx-auto px-5 sm:px-8 py-8 sm:py-12 pb-24 md:pb-16">
        {/* Quiet inline APK auto-update progress / install bar */}
        {updateStatus &&
          (updateStatus.state === 'downloading' || updateStatus.state === 'ready') &&
          activeTab !== 'options' && (
            <div
              role="status"
              className="mb-8 pb-3 border-b border-[var(--accent)]/35 flex flex-wrap items-center justify-between gap-3 text-sm"
            >
              <span>
                {updateStatus.state === 'downloading'
                  ? `Téléchargement de la mise à jour v${updateStatus.latestVersionName}${
                      updateStatus.progress > 0 ? ` (${updateStatus.progress} %)` : ''
                    }…`
                  : `Mise à jour v${updateStatus.latestVersionName} téléchargée et prête à installer.`}
              </span>
              {updateStatus.state === 'ready' && (
                <button
                  type="button"
                  onClick={() => installAndroidUpdate()}
                  className="min-h-[34px] px-3.5 rounded-md bg-[var(--accent)] text-[#FAF9F6] text-xs font-medium whitespace-nowrap"
                >
                  Installer maintenant
                </button>
              )}
            </div>
          )}

        {/* Quiet inline feedback line */}
        {notice && (
          <div
            role="status"
            className="mb-8 pb-3 border-b border-[var(--accent)]/30 flex items-center justify-between gap-4 text-sm"
          >
            <span>{notice}</span>
            <button
              type="button"
              onClick={() => setNotice(null)}
              className="text-xs text-[#66645E] dark:text-[#9C9A92] underline underline-offset-4"
            >
              Fermer
            </button>
          </div>
        )}

        {activeTab === 'alarms' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-14 items-start">
            {/* Left 40% (5 cols): Circular Horological Clock & Quick Controls */}
            <aside className="lg:col-span-5 space-y-6 lg:sticky lg:top-24">
              <CircularClockDial
                now={now}
                nextAlarmInfo={nextAlarmInfo}
                activeSnooze={activeSnooze}
                onCancelSnooze={() => {
                  if (!activeSnooze) return;
                  const snoozed = alarms.find((a) => a.id === activeSnooze.alarmId);
                  if (snoozed) {
                    runGuarded(snoozed, { kind: 'cancelSnooze', alarmId: snoozed.id });
                    return;
                  }
                  setActiveSnooze(null);
                  showNotice('Rappel annulé.');
                }}
              />

              {pendingCheck && (
                <div className="pt-4 border-t border-black/10 dark:border-white/10 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="text-[var(--accent)] font-medium">
                    Vérification de réveil{' '}
                    {formatCountdownFrench(new Date(pendingCheck.checkAt), now)}
                  </span>
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() => {
                        const triggered = pendingCheck;
                        setPendingCheck(null);
                        soundEngine.playCheckChime();
                        setWakeCheckModal({ check: triggered, secondsLeft: 60 });
                      }}
                      className="underline underline-offset-4 text-[#181816] dark:text-[#F4F3EF]"
                    >
                      Vérifier maintenant
                    </button>
                    <button
                      type="button"
                      onClick={() => setPendingCheck(null)}
                      className="underline underline-offset-4 text-[#66645E] dark:text-[#9C9A92]"
                    >
                      Annuler
                    </button>
                  </div>
                </div>
              )}

              {/* Compact Quick Actions below dial (Themes moved to Options) */}
              <div className="border-t border-black/10 dark:border-white/10 pt-5 space-y-4">
                <div className="flex flex-wrap items-center justify-center lg:justify-start gap-2.5">
                  <button
                    type="button"
                    onClick={createQuickOneMinAlarm}
                    className="min-h-[42px] px-3.5 rounded-md border border-black/15 dark:border-white/15 text-xs font-medium hover:border-[var(--accent)] transition-colors whitespace-nowrap"
                  >
                    Alarme rapide +1 min
                  </button>
                  <button
                    type="button"
                    onClick={handleExportHtml}
                    className="min-h-[42px] px-3.5 rounded-md border border-black/15 dark:border-white/15 text-xs font-medium inline-flex items-center gap-1.5 hover:bg-black/5 dark:hover:bg-white/5 transition-colors whitespace-nowrap"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Exporter .html
                  </button>
                </div>

                {sleepSession && (
                  <div className="pt-1 text-xs text-[#66645E] dark:text-[#9C9A92] flex items-center justify-between">
                    <span>Suivi nocturne en cours</span>
                    <button
                      type="button"
                      onClick={() => setActiveTab('tracking')}
                      className="text-[var(--accent)] underline underline-offset-4 font-medium"
                    >
                      Ouvrir le suivi
                    </button>
                  </div>
                )}
              </div>
            </aside>

            {/* Right 60% (7 cols): Full-Width Ruled Alarm List */}
            <section className="lg:col-span-7 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 pb-1">
                <div className="flex items-baseline gap-3">
                  <h1 className="font-display text-2xl sm:text-3xl font-semibold">
                    Vos alarmes
                  </h1>
                  <span className="text-xs font-medium text-[var(--accent)] font-mono-tabular">
                    {alarms.filter((a) => a.enabled).length} / {alarms.length} actives
                  </span>
                </div>
                {alarms.length > 0 && !selectionMode && (
                  <button
                    type="button"
                    onClick={() => {
                      setSelectionMode(true);
                      setSelectedAlarmIds([]);
                    }}
                    className="min-h-[36px] px-3 rounded-md border border-black/12 dark:border-white/12 text-xs font-medium text-[#66645E] dark:text-[#9C9A92] hover:border-[var(--accent)] hover:text-[var(--accent)] transition-colors duration-150"
                  >
                    Sélectionner
                  </button>
                )}
              </div>

              {sortedAlarms.length > 0 && (
                <div className="flex gap-2" role="group" aria-label="Affichage des alarmes">
                  <button
                    type="button"
                    onClick={() => setAlarmsView('all')}
                    aria-pressed={alarmsView === 'all'}
                    className={`min-h-[40px] px-4 rounded-md border text-xs font-medium ${
                      alarmsView === 'all'
                        ? 'bg-[var(--accent)] text-[#FAF9F6] border-transparent'
                        : 'border-black/15 dark:border-white/15'
                    }`}
                  >
                    Tout voir
                  </button>
                  <button
                    type="button"
                    onClick={() => setAlarmsView('compact')}
                    aria-pressed={alarmsView === 'compact'}
                    className={`min-h-[40px] px-4 rounded-md border text-xs font-medium ${
                      alarmsView === 'compact'
                        ? 'bg-[var(--accent)] text-[#FAF9F6] border-transparent'
                        : 'border-black/15 dark:border-white/15'
                    }`}
                  >
                    Compact
                  </button>
                </div>
              )}

              {selectionMode && sortedAlarms.length > 0 && (
                <div className="border-t border-black/10 dark:border-white/10 pt-3 flex flex-wrap items-center justify-between gap-3">
                  <button
                    type="button"
                    onClick={toggleSelectAllAlarms}
                    className="min-h-[40px] inline-flex items-center gap-2.5 text-xs font-medium text-[#181816] dark:text-[#F4F3EF] hover:text-[var(--accent)] transition-colors duration-150"
                  >
                    <span
                      className={`w-5 h-5 rounded flex items-center justify-center border transition-colors duration-150 ${
                        selectedAlarmIds.length === alarms.length && alarms.length > 0
                          ? 'bg-[var(--accent)] border-[var(--accent)] text-[#FAF9F6]'
                          : 'border-black/25 dark:border-white/25'
                      }`}
                    >
                      {selectedAlarmIds.length === alarms.length && alarms.length > 0 && (
                        <Check className="w-3.5 h-3.5" />
                      )}
                    </span>
                    <span>
                      {selectedAlarmIds.length === alarms.length
                        ? 'Tout désélectionner'
                        : 'Tout sélectionner'}
                    </span>
                    <span className="font-mono-tabular text-[#66645E] dark:text-[#9C9A92]">
                      ({selectedAlarmIds.length}/{alarms.length})
                    </span>
                  </button>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={exitSelectionMode}
                      className="min-h-[40px] px-3 rounded-md border border-black/12 dark:border-white/12 text-xs font-medium hover:bg-black/5 dark:hover:bg-white/8 transition-colors duration-150"
                    >
                      Annuler
                    </button>
                    <button
                      type="button"
                      disabled={selectedAlarmIds.length === 0}
                      onClick={handleDeleteSelectedAlarms}
                      className="min-h-[40px] px-3.5 rounded-md bg-[var(--accent)] hover:opacity-90 disabled:opacity-40 disabled:cursor-not-allowed text-[#FAF9F6] text-xs font-medium inline-flex items-center gap-1.5 transition-opacity duration-150 whitespace-nowrap"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Supprimer ({selectedAlarmIds.length})
                    </button>
                  </div>
                </div>
              )}

              {sortedAlarms.length === 0 ? (
                <div className="border-y border-black/10 dark:border-white/10 py-14 text-center space-y-4">
                  <p className="text-sm text-[#66645E] dark:text-[#9C9A92]">
                    Aucune alarme enregistrée. Créez votre premier réveil récurrent.
                  </p>
                  <button
                    type="button"
                    onClick={openNewAlarm}
                    className="min-h-[44px] px-5 rounded-md bg-[var(--accent)] hover:opacity-90 text-[#FAF9F6] text-sm font-medium transition-opacity"
                  >
                    Créer une alarme
                  </button>
                </div>
              ) : (
              (() => {
                const renderAlarm = (alarm: Alarm) => {
                    const ringName =
                      RINGTONES.find((r) => r.id === alarm.ringtone)?.name ?? alarm.ringtone;
                    const guardLevel = getAlarmGuard(alarm, guardContext).level;
                    const missionLabel =
                      alarm.mission === 'none'
                        ? MISSION_LABELS.none.short
                        : `${MISSION_LABELS[alarm.mission].short} (${DIFFICULTY_LABELS[alarm.difficulty]})`;
                    const isSelected = selectionMode && selectedAlarmIds.includes(alarm.id);

                    return (
                      <article
                        key={alarm.id}
                        onClick={selectionMode ? () => toggleSelectAlarm(alarm.id) : undefined}
                        className={`py-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 transition-colors duration-150 ${
                          selectionMode
                            ? `cursor-pointer select-none ${
                                isSelected
                                  ? 'bg-[var(--accent-soft)] -mx-3 px-3 rounded-md opacity-100'
                                  : alarm.enabled
                                    ? 'opacity-100'
                                    : 'opacity-65'
                              }`
                            : alarm.enabled
                              ? 'opacity-100'
                              : 'opacity-55'
                        }`}
                      >
                        <div className="flex items-start sm:items-center gap-3.5 flex-1 min-w-0">
                          {selectionMode && (
                            <button
                              type="button"
                              role="checkbox"
                              aria-checked={isSelected}
                              aria-label={`Sélectionner ${alarm.time} ${alarm.label}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                toggleSelectAlarm(alarm.id);
                              }}
                              className={`mt-1.5 sm:mt-0 w-5 h-5 shrink-0 rounded flex items-center justify-center border transition-colors duration-150 ${
                                isSelected
                                  ? 'bg-[var(--accent)] border-[var(--accent)] text-[#FAF9F6]'
                                  : 'border-black/25 dark:border-white/25 bg-transparent'
                              }`}
                            >
                              {isSelected && <Check className="w-3.5 h-3.5" />}
                            </button>
                          )}

                          {/* Alarm time & clean unboxed metadata */}
                          <div
                            onClick={
                              selectionMode
                                ? undefined
                                : () => setEditingAlarm({ alarm, isNew: false })
                            }
                            className="flex-1 min-w-0 cursor-pointer group"
                          >
                            <div className="flex items-baseline gap-3.5">
                              <span className="font-mono-tabular text-4xl sm:text-[2.65rem] font-semibold tracking-tight leading-none group-hover:text-[var(--accent)] transition-colors">
                                {alarm.time}
                              </span>
                              <span className="text-base font-medium truncate">
                                {alarm.label}
                              </span>
                            </div>

                            <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[#66645E] dark:text-[#9C9A92]">
                              <span
                                className={`font-medium ${
                                  alarm.enabled
                                    ? 'text-[var(--accent)]'
                                    : 'text-[#66645E] dark:text-[#9C9A92]'
                                }`}
                              >
                                {formatDaysSummary(alarm.days)}
                              </span>
                              <span aria-hidden="true">·</span>
                              <span>{missionLabel}</span>
                              <span aria-hidden="true">·</span>
                              <span>{ringName}</span>
                              {guardLevel !== 'free' && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span className="inline-flex items-center gap-1 font-medium text-[var(--accent)]">
                                    <Lock className="w-3 h-3" />
                                    {guardLevel === 'locked' ? 'Verrouillé' : 'Code requis'}
                                  </span>
                                </>
                              )}
                              {alarm.snoozeMinutes > 0 && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span>Rappel {alarm.snoozeMinutes} min</span>
                                </>
                              )}
                              {alarm.wakeUpCheck && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span>Vérif. réveil</span>
                                </>
                              )}
                            </div>
                          </div>
                        </div>

                        {/* Action controls: Test, Edit, Tactile Switch (hidden in selection mode) */}
                        {!selectionMode && (
                          <div className="flex items-center gap-2 shrink-0 self-end sm:self-center">
                            <button
                              type="button"
                              onClick={() => launchAlarm(alarm, 0, true)}
                              title="Déclencher maintenant pour tester la sonnerie et le défi"
                              className="min-h-[42px] px-3 rounded-md border border-black/12 dark:border-white/12 text-xs font-medium inline-flex items-center gap-1.5 hover:border-[var(--accent)] hover:text-[var(--accent)] transition-colors whitespace-nowrap"
                            >
                              <Play className="w-3.5 h-3.5" />
                              Tester
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingAlarm({ alarm, isNew: false })}
                              aria-label={`Modifier ${alarm.label}`}
                              className="min-w-[42px] min-h-[42px] rounded-md border border-black/12 dark:border-white/12 flex items-center justify-center hover:bg-black/5 dark:hover:bg-white/8 transition-colors"
                            >
                              <Pencil className="w-4 h-4" />
                            </button>

                            {/* Tactile Braun-style toggle switch */}
                            <button
                              type="button"
                              role="switch"
                              aria-checked={alarm.enabled}
                              aria-label={`${alarm.enabled ? 'Désactiver' : 'Activer'} ${alarm.label}`}
                              onClick={() => toggleAlarmEnabled(alarm.id)}
                              className={`relative ml-1 w-12 h-7 rounded-full transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)] ${
                                alarm.enabled
                                  ? 'bg-[var(--accent)]'
                                  : 'bg-black/15 dark:bg-white/18'
                              }`}
                            >
                              <span
                                className={`block w-5 h-5 rounded-full bg-[#FAF9F6] transition-transform duration-150 ${
                                  alarm.enabled ? 'translate-x-6' : 'translate-x-1'
                                }`}
                              />
                            </button>
                          </div>
                        )}
                      </article>
                    );
                };
                const listCls =
                  'divide-y divide-black/10 dark:divide-white/10 border-y border-black/10 dark:border-white/10';
                if (alarmsView === 'all') {
                  return <div className={listCls}>{sortedAlarms.map(renderAlarm)}</div>;
                }
                const groups = new Map<string, Alarm[]>();
                for (const a of sortedAlarms) {
                  const h = a.time.slice(0, 2);
                  groups.set(h, [...(groups.get(h) ?? []), a]);
                }
                return (
                  <div className={listCls}>
                    {[...groups.entries()].map(([h, list]) => {
                      const hourNum = parseInt(h, 10);
                      const open = openHours.includes(h);
                      const activeCount = list.filter((a) => a.enabled).length;
                      return (
                        <div key={h}>
                          <button
                            type="button"
                            aria-expanded={open}
                            onClick={() =>
                              setOpenHours((prev) =>
                                prev.includes(h) ? prev.filter((x) => x !== h) : [...prev, h]
                              )
                            }
                            className="w-full min-h-[56px] py-3 flex items-center justify-between gap-3 text-left hover:text-[var(--accent)] transition-colors"
                          >
                            <span className="flex items-baseline gap-3">
                              <span className="font-mono-tabular text-2xl font-semibold">
                                {hourNum}h – {(hourNum + 1) % 24}h
                              </span>
                              <span className="text-xs text-[#66645E] dark:text-[#9C9A92]">
                                {list.length} réveil{list.length > 1 ? 's' : ''}
                                {activeCount !== list.length ? ` · ${activeCount} actif${activeCount > 1 ? 's' : ''}` : ''}
                              </span>
                            </span>
                            <ChevronDown
                              className={`w-5 h-5 shrink-0 transition-transform duration-150 ${open ? 'rotate-180' : ''}`}
                            />
                          </button>
                          {open && (
                            <div className="divide-y divide-black/10 dark:divide-white/10 border-t border-black/10 dark:border-white/10 pl-3">
                              {list.map(renderAlarm)}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                );
              })()
              )}
            </section>
          </div>
        )}

        {activeTab === 'missions' && <MissionLabView defaultRingtone={defaultRingtone} />}

        {activeTab === 'tracking' && (
          <SleepTrackerView
            logs={sleepLogs}
            alarms={alarms}
            activeSession={sleepSession}
            nativeMicLevel={nativeMicLevel}
            nativeMicActive={nativeMicActive}
            onStartSession={handleStartSleepSession}
            onUpdateSessionCapture={(peaks, events, clips) =>
              setSleepSession((prev) =>
                prev
                  ? {
                      ...prev,
                      soundPeaks: peaks,
                      soundEvents: events ?? prev.soundEvents,
                      audioClips: clips ?? prev.audioClips,
                    }
                  : null
              )
            }
            onEndSession={handleEndSleepSession}
            onAddManualLog={(entry) => {
              setSleepLogs((prev) => [entry, ...prev]);
              showNotice('Nuit ajoutée au journal.');
            }}
            onDeleteLog={(id) => {
              const target = sleepLogs.find((l) => l.id === id);
              target?.audioClips?.forEach((c) => {
                if (c.relativePath) deleteNativeSleepClip(c.relativePath);
              });
              setSleepLogs((prev) => prev.filter((l) => l.id !== id));
            }}
            onMarkClipsSaved={handleMarkClipsSaved}
            onNotify={showNotice}
            onExportHtml={handleExportHtml}
          />
        )}

        {activeTab === 'sounds' && (
          <SoundCatalogView
            randomExcluded={randomExcluded}
            onSetRandomExcluded={setRandomExcluded}
            defaultRingtone={defaultRingtone}
            onSetDefaultRingtone={(id) => {
              setDefaultRingtone(id);
              const name = RINGTONES.find((r) => r.id === id)?.name ?? id;
              showNotice(`« ${name} » définie comme sonnerie par défaut.`);
            }}
          />
        )}

        {activeTab === 'options' && (
          <OptionsView
            themeMode={themeMode}
            onChangeThemeMode={(mode) => {
              setThemeMode(mode);
              const label = mode === 'light' ? 'Clair' : mode === 'dark' ? 'Sombre' : 'Auto';
              showNotice(`Thème « ${label} » appliqué.`);
            }}
            accentPalette={accentPalette}
            onChangeAccentPalette={(palette) => {
              setAccentPalette(palette);
              const meta = ACCENT_PALETTES.find((p) => p.id === palette);
              if (meta) showNotice(`Couleur « ${meta.label} » appliquée.`);
            }}
            antiCheat={antiCheat}
            onChangeAntiCheat={(next) => {
              setAntiCheat(next);
              showNotice('Options de protection mises à jour.');
            }}
            updateStatus={updateStatus}
            webAutoUpdate={webUpdateCfg.enabled}
            webRepo={webUpdateCfg.repo}
            onChangeWebAutoUpdate={(enabled, repo) => setWebUpdateCfg({ enabled, repo })}
            onNotify={showNotice}
            guardPin={guardPin}
            onChangeGuardPin={(pin) => {
              setGuardPin(pin);
              showNotice('Code PIN enregistré.');
            }}
            alarmVolume={alarmVolume}
            onChangeAlarmVolume={(volume) => {
              if (
                volume < alarmVolume &&
                alarms.some(
                  (a) => a.volume > volume && getAlarmGuard(a, guardContext).level !== 'free'
                )
              ) {
                showNotice(
                  `Impossible de baisser le volume quand un réveil sonne dans moins de ${FREE_CHANGE_HOURS} h.`
                );
                return;
              }
              setAlarmVolume(volume);
              setAlarms((prev) => prev.map((a) => ({ ...a, volume })));
              showNotice(`Volume des alarmes réglé sur ${Math.round(volume * 100)} %.`);
            }}
            lockWindowMin={lockWindowMin}
            onChangeLockWindow={(minutes) => {
              if (
                minutes < lockWindowMin &&
                alarms.some((a) => getAlarmGuard(a, guardContext).level !== 'free')
              ) {
                showNotice(
                  `Impossible de raccourcir le verrou quand un réveil sonne dans moins de ${FREE_CHANGE_HOURS} h.`
                );
                return;
              }
              setLockWindowMin(minutes);
              showNotice(`Verrou après sonnerie réglé sur ${minutes} min.`);
            }}
          />
        )}
      </main>

      {/* Mobile Fixed Bottom Thumb Navigation (<= 64px height to respect 15% mobile sticky cap) */}
      <nav
        aria-label="Navigation mobile"
        className="md:hidden fixed bottom-0 left-0 right-0 z-30 bg-[var(--bg-canvas)]/95 backdrop-blur-md border-t border-black/10 dark:border-white/10 transition-colors duration-200"
      >
        <div className="grid grid-cols-5 h-16">
          {navItems.map((item) => {
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium transition-colors ${
                  active
                    ? 'text-[var(--accent)]'
                    : 'text-[#66645E] dark:text-[#9C9A92]'
                }`}
              >
                <span
                  className={`px-3 py-1 rounded-full transition-colors ${
                    active ? 'bg-[var(--accent-soft)]' : ''
                  }`}
                >
                  {item.icon}
                </span>
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>
      </nav>

      {/* Alarm Editor Slide-over Drawer */}
      {editingAlarm && (
        <AlarmEditorDrawer
          alarm={editingAlarm.alarm}
          isNew={editingAlarm.isNew}
          onSave={handleSaveAlarm}
          onSaveMany={handleSaveManyAlarms}
          onDelete={handleDeleteAlarm}
          onClose={() => setEditingAlarm(null)}
        />
      )}

      {/* Alarm protection: chain lock or less than 12 h before, unlocked with the PIN code */}
      {guardPrompt && (
        <div
          className="fixed inset-0 z-[60] bg-black/60 backdrop-blur-[2px] flex items-center justify-center p-5"
          role="dialog"
          aria-modal="true"
          aria-label="Protection du réveil"
        >
          <div className="w-full max-w-md max-h-[92vh] overflow-y-auto rounded-xl bg-[var(--bg-canvas)] text-[#181816] dark:text-[#F4F3EF] border border-[var(--accent-border)] p-7 space-y-5">
            <div className="flex items-center gap-2 text-xs font-medium text-[var(--accent)]">
              <Lock className="w-4 h-4" />
              {guardPrompt.label}
            </div>
            <h2 className="font-display text-2xl font-semibold text-balance">
              {guardPrompt.mode === 'locked'
                ? guardPrompt.action.kind === 'deleteMany' &&
                  guardPrompt.action.alarmIds.length > 1
                  ? 'Réveils verrouillés'
                  : 'Réveil verrouillé'
                : 'Code PIN obligatoire'}
            </h2>
            <p className="text-sm text-[#66645E] dark:text-[#9C9A92]">
              {guardPrompt.action.kind === 'deleteMany' &&
              guardPrompt.action.alarmIds.length > 1
                ? guardPrompt.mode === 'locked'
                  ? `Au moins un des réveils sélectionnés est programmé dans les ${lockWindowMin} minutes suivant la dernière sonnerie.`
                  : `Au moins un des réveils sélectionnés sonne dans moins de ${FREE_CHANGE_HOURS} h.`
                : guardPrompt.mode === 'locked'
                  ? `Un réveil vient de sonner et celui-ci est programmé dans les ${lockWindowMin} minutes qui suivent.`
                  : `Ce réveil sonne dans moins de ${FREE_CHANGE_HOURS} h.`}{' '}
              {guardPin
                ? guardPrompt.action.kind === 'deleteMany'
                  ? 'Entrez votre code PIN pour confirmer la suppression.'
                  : 'Entrez votre code PIN pour le désactiver, le modifier ou le supprimer.'
                : 'Aucun code PIN n’est encore défini : créez-le maintenant. Il vous sera demandé à chaque fois.'}
            </p>
            {guardPin ? (
              <PinPad
                title="Code PIN"
                submitLabel="Valider"
                onSubmit={(pin) => {
                  if (pin !== guardPin) return 'Code incorrect.';
                  const action = guardPrompt.action;
                  setGuardPrompt(null);
                  applyGuardedAction(action);
                  return null;
                }}
              />
            ) : (
              <PinSetup
                submitLabel="Enregistrer et valider"
                onDone={(pin) => {
                  setGuardPin(pin);
                  const action = guardPrompt.action;
                  setGuardPrompt(null);
                  applyGuardedAction(action);
                  showNotice('Code PIN enregistré. Modifiable dans Options.');
                }}
              />
            )}
            <button
              type="button"
              onClick={() => setGuardPrompt(null)}
              className="w-full min-h-[44px] rounded-lg border border-black/12 dark:border-white/12 text-sm font-medium"
            >
              {guardPrompt.action.kind === 'deleteMany' &&
              guardPrompt.action.alarmIds.length > 1
                ? 'Annuler, je garde mes réveils'
                : 'Annuler, je garde mon réveil'}
            </button>
          </div>
        </div>
      )}

      {/* Full-Screen Active Alarm & Mission Overlay */}
      {ringingState && (
        <RingingOverlay
          alarm={ringingState.alarm}
          snoozeCount={ringingState.snoozeCount}
          preventVolumeDown={antiCheat.preventVolumeDown}
          preventAppExit={antiCheat.preventAppExit}
          onDismiss={handleDismissAlarm}
          onSnooze={handleSnoozeAlarm}
          onToggleMuteTemporary={handleToggleTempMute}
          isMuted={ringMuted}
        />
      )}

      {/* Alarmy Wake-Up Check Confirmation Modal */}
      {wakeCheckModal && (
        <div
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-[2px] flex items-center justify-center p-5"
          role="dialog"
          aria-modal="true"
          aria-label="Vérification de réveil"
        >
          <div className="w-full max-w-md rounded-xl bg-[var(--bg-canvas)] text-[#181816] dark:text-[#F4F3EF] border border-[var(--accent-border)] p-7 space-y-5">
            <div className="text-xs font-medium text-[var(--accent)]">
              Vérification de réveil · {wakeCheckModal.check.alarmLabel}
            </div>
            <h2 className="font-display text-2xl font-semibold text-balance">
              Êtes-vous bien réveillé(e) ?
            </h2>
            <p className="text-sm text-[#66645E] dark:text-[#9C9A92]">
              Sans confirmation de votre part dans{' '}
              <strong className="font-mono-tabular text-[#181816] dark:text-[#F4F3EF]">
                {wakeCheckModal.secondsLeft} s
              </strong>
              , l’alarme se redéclenchera automatiquement.
            </p>
            <button
              type="button"
              onClick={() => {
                setWakeCheckModal(null);
                showNotice('Réveil confirmé. Bonne journée.');
              }}
              className="w-full min-h-[50px] rounded-lg bg-[var(--accent)] hover:opacity-90 text-[#FAF9F6] text-sm font-medium inline-flex items-center justify-center gap-2 transition-opacity"
            >
              <Check className="w-4 h-4" />
              Oui, je suis debout
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
