import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Download,
  HardDriveDownload,
  Mic,
  MicOff,
  Moon,
  Pause,
  Play,
  Plus,
  Square,
  Trash2,
  Volume2,
} from 'lucide-react';
import {
  ActiveSleepSession,
  Alarm,
  AmbientSoundId,
  SleepAudioClip,
  SleepLogEntry,
  SoundPeakEvent,
} from '../types/alarm';
import {
  AMBIENT_SOUNDS,
  formatDurationFrench,
  MISSION_LABELS,
} from '../data/defaults';
import { soundEngine } from '../audio/soundEngine';
import {
  getAndroidPermissions,
  isAndroidApk,
  requestBatteryExemption,
  requestMicrophonePermission,
  saveNightAudioToPhone,
  saveSleepClipToPhone,
  startNativeSleepMonitor,
} from '../native/androidBridge';
import { getCurrentWeekInfoFrench, getMondayWeekKey } from '../utils/weekRetention';

interface SleepTrackerViewProps {
  logs: SleepLogEntry[];
  alarms: Alarm[];
  activeSession: ActiveSleepSession | null;
  nativeMicLevel: number;
  nativeMicActive: boolean;
  onStartSession: (ambient: AmbientSoundId | null, micEnabled: boolean) => void;
  onUpdateSessionCapture: (
    peaks: number,
    events?: SoundPeakEvent[],
    clips?: SleepAudioClip[]
  ) => void;
  onEndSession: (quality: SleepLogEntry['quality']) => void;
  onAddManualLog: (entry: SleepLogEntry) => void;
  onDeleteLog: (id: string) => void;
  onMarkClipsSaved: (logId: string | 'active', clipIds: string[], location: string) => void;
  onNotify: (msg: string) => void;
  onExportHtml: () => void;
}

function formatSecCompact(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return m > 0 ? `${m}m ${r.toString().padStart(2, '0')}s` : `${r} s`;
}

function getClipWaveformBars(clipId: string, peakLevel: number, count = 28): number[] {
  let seed = 2166136261;
  for (let i = 0; i < clipId.length; i++) {
    seed ^= clipId.charCodeAt(i);
    seed = Math.imul(seed, 16777619);
  }
  const peakBoost = Math.min(1, Math.max(0.42, peakLevel / 85));
  const bars: number[] = [];
  for (let i = 0; i < count; i++) {
    seed = Math.imul(seed ^ (i * 2654435761), 1597334677);
    const rand = ((seed >>> 0) % 1000) / 1000;
    const envelope = Math.sin(((i + 0.5) / count) * Math.PI);
    const h = Math.round(18 + (0.28 + 0.72 * envelope) * rand * 82 * peakBoost);
    bars.push(Math.min(100, Math.max(16, h)));
  }
  return bars;
}

export const SleepTrackerView: React.FC<SleepTrackerViewProps> = ({
  logs,
  alarms,
  activeSession,
  nativeMicLevel,
  nativeMicActive,
  onStartSession,
  onUpdateSessionCapture,
  onEndSession,
  onAddManualLog,
  onDeleteLog,
  onMarkClipsSaved,
  onNotify,
  onExportHtml,
}) => {
  const nativeMode = isAndroidApk();
  const [selectedAmbient, setSelectedAmbient] = useState<AmbientSoundId | null>('pluie-douce');
  const [ambientTimerMin, setAmbientTimerMin] = useState<number>(30);
  const [micRequested, setMicRequested] = useState(true);
  const [androidMicGranted, setAndroidMicGranted] = useState<boolean>(() =>
    nativeMode ? Boolean(getAndroidPermissions()?.microphone) : true
  );
  const [androidBatteryExempt, setAndroidBatteryExempt] = useState<boolean>(() =>
    nativeMode ? Boolean(getAndroidPermissions()?.battery) : true
  );
  const [webMicLevel, setWebMicLevel] = useState(0);
  const [micError, setMicError] = useState('');
  const [elapsedSec, setElapsedSec] = useState(0);
  const [endingQuality, setEndingQuality] = useState<SleepLogEntry['quality']>('reposé');
  const [showEndConfirm, setShowEndConfirm] = useState(false);

  // Inline audio playback state for recorded sleep clips
  const [playingClipId, setPlayingClipId] = useState<string | null>(null);
  const [playCurrentTime, setPlayCurrentTime] = useState(0);
  const [playDuration, setPlayDuration] = useState(0);
  const [savingId, setSavingId] = useState<string | null>(null);
  const audioElRef = useRef<HTMLAudioElement | null>(null);
  const playQueueRef = useRef<SleepAudioClip[]>([]);

  // Manual log state
  const [showManualForm, setShowManualForm] = useState(false);
  const [manualBed, setManualBed] = useState('23:15');
  const [manualWake, setManualWake] = useState('06:50');
  const [manualQuality, setManualQuality] = useState<SleepLogEntry['quality']>('reposé');

  const micStreamRef = useRef<MediaStream | null>(null);
  const micCtxRef = useRef<AudioContext | null>(null);
  const micIntervalRef = useRef<number | null>(null);
  const webRecorderRef = useRef<MediaRecorder | null>(null);
  const webRecStopTimerRef = useRef<number | null>(null);
  const lastPeakRef = useRef<number>(0);
  const peaksCountRef = useRef<number>(activeSession?.soundPeaks ?? 0);
  const eventsRef = useRef<SoundPeakEvent[]>(activeSession?.soundEvents ?? []);
  const clipsRef = useRef<SleepAudioClip[]>(activeSession?.audioClips ?? []);

  useEffect(() => {
    peaksCountRef.current = activeSession?.soundPeaks ?? 0;
    eventsRef.current = activeSession?.soundEvents ?? [];
    clipsRef.current = activeSession?.audioClips ?? [];
  }, [activeSession?.soundPeaks, activeSession?.soundEvents, activeSession?.audioClips]);

  // Cleanup audio playback on unmount
  useEffect(() => {
    return () => {
      if (audioElRef.current) {
        audioElRef.current.pause();
        audioElRef.current = null;
      }
      playQueueRef.current = [];
    };
  }, []);

  // Listen for Android runtime microphone & battery permissions
  useEffect(() => {
    if (!nativeMode) return;
    const syncPerm = () => {
      const p = getAndroidPermissions();
      const granted = Boolean(p?.microphone);
      setAndroidMicGranted(granted);
      setAndroidBatteryExempt(Boolean(p?.battery));
      if (granted) setMicError('');
    };
    const onMicResult = (ev: Event) => {
      const detail = (ev as CustomEvent<{ granted: boolean }>).detail;
      const granted = Boolean(detail?.granted);
      setAndroidMicGranted(granted);
      if (granted) {
        setMicError('');
        if (activeSession && activeSession.micMonitoring) {
          startNativeSleepMonitor(activeSession.startedAt, true);
        }
      } else {
        setMicError(
          'Autorisation microphone refusée : appuyez sur « Autoriser le micro » pour enregistrer la bande son.'
        );
      }
    };
    window.addEventListener('eveil-android-permissions-updated', syncPerm);
    window.addEventListener('eveil-mic-permission-result', onMicResult);
    window.addEventListener('focus', syncPerm);
    return () => {
      window.removeEventListener('eveil-android-permissions-updated', syncPerm);
      window.removeEventListener('eveil-mic-permission-result', onMicResult);
      window.removeEventListener('focus', syncPerm);
    };
  }, [nativeMode, activeSession]);

  // Live session elapsed timer
  useEffect(() => {
    if (!activeSession) {
      setElapsedSec(0);
      return;
    }
    const tick = () => {
      setElapsedSec(Math.max(0, Math.floor((Date.now() - activeSession.startedAt) / 1000)));
    };
    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, [activeSession]);

  // Ambient sleep timer auto-fade
  useEffect(() => {
    if (!activeSession || !activeSession.ambientSound || ambientTimerMin <= 0) return;
    const timeout = window.setTimeout(() => {
      soundEngine.stopAmbient();
    }, ambientTimerMin * 60_000);
    return () => window.clearTimeout(timeout);
  }, [activeSession, ambientTimerMin]);

  // Web-only microphone monitoring + voice-activated MediaRecorder clips
  // (Android APK uses native SleepMonitorService so it survives overnight screen-off & MIUI)
  const stopWebMicMonitor = () => {
    if (webRecStopTimerRef.current !== null) {
      window.clearTimeout(webRecStopTimerRef.current);
      webRecStopTimerRef.current = null;
    }
    if (webRecorderRef.current && webRecorderRef.current.state !== 'inactive') {
      try {
        webRecorderRef.current.stop();
      } catch {
        // Ignore
      }
    }
    webRecorderRef.current = null;
    if (micIntervalRef.current !== null) {
      window.clearInterval(micIntervalRef.current);
      micIntervalRef.current = null;
    }
    if (micStreamRef.current) {
      micStreamRef.current.getTracks().forEach((t) => t.stop());
      micStreamRef.current = null;
    }
    if (micCtxRef.current) {
      void micCtxRef.current.close();
      micCtxRef.current = null;
    }
    setWebMicLevel(0);
  };

  useEffect(() => {
    if (nativeMode) return;
    if (!activeSession || !activeSession.micMonitoring) {
      stopWebMicMonitor();
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        micStreamRef.current = stream;
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        const ctx = new AudioCtx();
        if (ctx.state === 'suspended') {
          await ctx.resume();
        }
        micCtxRef.current = ctx;
        const src = ctx.createMediaStreamSource(stream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 256;
        src.connect(analyser);
        const data = new Uint8Array(analyser.frequencyBinCount);

        const startWebClip = (triggerTime: number, triggerLevel: number) => {
          if (typeof MediaRecorder === 'undefined') return;
          if (webRecorderRef.current && webRecorderRef.current.state === 'recording') {
            // Extend silence tail
            if (webRecStopTimerRef.current !== null) {
              window.clearTimeout(webRecStopTimerRef.current);
            }
            webRecStopTimerRef.current = window.setTimeout(() => {
              if (webRecorderRef.current && webRecorderRef.current.state === 'recording') {
                webRecorderRef.current.stop();
              }
            }, 3500);
            return;
          }
          try {
            const chunks: BlobPart[] = [];
            const recorder = new MediaRecorder(stream);
            const clipPeak = triggerLevel;
            const clipStart = triggerTime;
            recorder.ondataavailable = (ev) => {
              if (ev.data && ev.data.size > 0) chunks.push(ev.data);
            };
            recorder.onstop = () => {
              if (chunks.length === 0) return;
              const blob = new Blob(chunks, { type: recorder.mimeType || 'audio/webm' });
              const url = URL.createObjectURL(blob);
              const durationSec = Math.max(2, Math.round((Date.now() - clipStart) / 1000));
              const time = new Date(clipStart).toLocaleTimeString('fr-FR', {
                hour: '2-digit',
                minute: '2-digit',
              });
              const clip: SleepAudioClip = {
                id: `webclip_${clipStart}`,
                fileName: `Eveil_${new Date(clipStart).toISOString().slice(0, 10)}_${time.replace(':', 'h')}.webm`,
                url,
                time,
                durationSec,
                peakLevel: clipPeak,
                weekKey: getMondayWeekKey(new Date(clipStart)),
              };
              const nextClips = [clip, ...clipsRef.current].slice(0, 30);
              clipsRef.current = nextClips;
              onUpdateSessionCapture(peaksCountRef.current, eventsRef.current, nextClips);
            };
            webRecorderRef.current = recorder;
            recorder.start();
            webRecStopTimerRef.current = window.setTimeout(() => {
              if (recorder.state === 'recording') recorder.stop();
            }, 4000);
          } catch {
            // Ignore MediaRecorder errors in restricted browsers
          }
        };

        micIntervalRef.current = window.setInterval(() => {
          if (cancelled) return;
          analyser.getByteTimeDomainData(data);
          let sum = 0;
          for (let i = 0; i < data.length; i++) {
            const v = (data[i] - 128) / 128;
            sum += v * v;
          }
          const rms = Math.sqrt(sum / data.length);
          const level = Math.min(100, Math.round(rms * 360));
          setWebMicLevel(level);
          const now = Date.now();
          if (level >= 28) {
            startWebClip(now, level);
          }
          if (level >= 32 && now - lastPeakRef.current > 4000) {
            lastPeakRef.current = now;
            peaksCountRef.current += 1;
            const time = new Date(now).toLocaleTimeString('fr-FR', {
              hour: '2-digit',
              minute: '2-digit',
            });
            const nextEvents = [{ time, level }, ...eventsRef.current].slice(0, 80);
            eventsRef.current = nextEvents;
            onUpdateSessionCapture(peaksCountRef.current, nextEvents, clipsRef.current);
          }
        }, 140);
      } catch {
        setMicError('Accès au microphone refusé : le suivi reste actif sans bande son.');
      }
    })();

    return () => {
      cancelled = true;
      stopWebMicMonitor();
    };
  }, [nativeMode, activeSession?.startedAt, activeSession?.micMonitoring]);

  const stopAudioPlayback = () => {
    if (audioElRef.current) {
      audioElRef.current.pause();
      audioElRef.current = null;
    }
    playQueueRef.current = [];
    setPlayingClipId(null);
    setPlayCurrentTime(0);
    setPlayDuration(0);
  };

  const playSingleClip = (clip: SleepAudioClip, remainingQueue: SleepAudioClip[] = []) => {
    if (playingClipId === clip.id && remainingQueue.length === 0) {
      stopAudioPlayback();
      return;
    }
    if (audioElRef.current) {
      audioElRef.current.pause();
      audioElRef.current = null;
    }
    playQueueRef.current = remainingQueue;

    const audio = new Audio(clip.url);
    audioElRef.current = audio;
    setPlayingClipId(clip.id);
    setPlayCurrentTime(0);
    setPlayDuration(clip.durationSec);

    audio.onloadedmetadata = () => {
      if (Number.isFinite(audio.duration) && audio.duration > 0) {
        setPlayDuration(audio.duration);
      }
    };
    audio.ontimeupdate = () => {
      setPlayCurrentTime(audio.currentTime);
    };
    audio.onended = () => {
      const next = playQueueRef.current.shift();
      if (next) {
        playSingleClip(next, playQueueRef.current);
      } else {
        setPlayingClipId(null);
        setPlayCurrentTime(0);
      }
    };
    audio.onerror = () => {
      setPlayingClipId(null);
      playQueueRef.current = [];
      onNotify('Impossible de lire cet extrait audio (fichier supprimé ou expiré).');
    };
    audio.play().catch(() => {
      setPlayingClipId(null);
      onNotify('Lecture audio bloquée par le navigateur.');
    });
  };

  const handlePlayAllClips = (clips: SleepAudioClip[]) => {
    if (clips.length === 0) return;
    // Play in chronological order (oldest -> newest)
    const chronological = [...clips].reverse();
    const first = chronological[0];
    const rest = chronological.slice(1);
    playSingleClip(first, rest);
  };

  const handleSaveSingleClip = (
    logId: string | 'active',
    dateStr: string,
    clip: SleepAudioClip
  ) => {
    const cleanTime = clip.time.replace(':', 'h');
    const displayName = `Eveil_${dateStr}_${cleanTime}.wav`;
    setSavingId(clip.id);

    if (nativeMode && clip.relativePath) {
      const res = saveSleepClipToPhone(clip.relativePath, displayName);
      setSavingId(null);
      if (res.ok) {
        const loc = res.location ?? `Musique/Eveil/${displayName}`;
        onMarkClipsSaved(logId, [clip.id], loc);
        onNotify(`Bande son sauvegardée dans ${loc}.`);
      } else {
        onNotify(res.error ?? 'Échec de la sauvegarde sur le téléphone.');
      }
      return;
    }

    // Web browser download fallback
    try {
      const a = document.createElement('a');
      a.href = clip.url;
      a.download = clip.fileName || displayName;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      onMarkClipsSaved(logId, [clip.id], 'Téléchargements');
      onNotify('Bande son téléchargée sur l’appareil.');
    } catch {
      onNotify('Impossible de télécharger cet extrait.');
    } finally {
      setSavingId(null);
    }
  };

  const handleSaveEntireNight = (logId: string | 'active', dateStr: string, clips: SleepAudioClip[]) => {
    if (clips.length === 0) return;
    const chronological = [...clips].reverse();
    const displayName = `Eveil_Nuit_${dateStr}.wav`;
    setSavingId(`night-${logId}`);

    if (nativeMode) {
      const relPaths = chronological
        .map((c) => c.relativePath)
        .filter((p): p is string => Boolean(p));
      if (relPaths.length === 0) {
        setSavingId(null);
        onNotify('Aucun fichier audio disponible à sauvegarder.');
        return;
      }
      const res = saveNightAudioToPhone(relPaths, displayName);
      setSavingId(null);
      if (res.ok) {
        const loc = res.location ?? `Musique/Eveil/${displayName}`;
        onMarkClipsSaved(
          logId,
          clips.map((c) => c.id),
          loc
        );
        onNotify(`Toute la bande son sauvegardée dans ${loc}.`);
      } else {
        onNotify(res.error ?? 'Échec de la sauvegarde de la nuit.');
      }
      return;
    }

    // Web fallback: download the latest clip
    handleSaveSingleClip(logId, dateStr, chronological[0]);
    setSavingId(null);
  };

  const handleToggleMicOption = (checked: boolean) => {
    setMicRequested(checked);
    setMicError('');
    if (checked && nativeMode) {
      const granted = Boolean(getAndroidPermissions()?.microphone);
      setAndroidMicGranted(granted);
      if (!granted) {
        requestMicrophonePermission();
      }
    }
  };

  const handleLaunchSleep = () => {
    setMicError('');
    if (micRequested && nativeMode && !getAndroidPermissions()?.microphone) {
      requestMicrophonePermission();
    }
    if (selectedAmbient) {
      soundEngine.startAmbient(selectedAmbient, 0.42);
    }
    onStartSession(selectedAmbient, micRequested);
  };

  const handleFinishSleep = () => {
    stopAudioPlayback();
    soundEngine.stopAmbient();
    stopWebMicMonitor();
    setShowEndConfirm(false);
    onEndSession(endingQuality);
  };

  const handleManualSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const [bh, bm] = manualBed.split(':').map(Number);
    const [wh, wm] = manualWake.split(':').map(Number);
    let mins = wh * 60 + wm - (bh * 60 + bm);
    if (mins <= 0) mins += 24 * 60;
    const today = new Date();
    onAddManualLog({
      id: `log-${Date.now()}`,
      date: today.toISOString().slice(0, 10),
      weekKey: getMondayWeekKey(today),
      bedtime: manualBed,
      wakeTime: manualWake,
      durationMinutes: mins,
      quality: manualQuality,
      missionUsed: 'none',
      missionSolveSeconds: 0,
      snoozeCount: 0,
      soundPeaks: 0,
      audioClips: [],
    });
    setShowManualForm(false);
  };

  // Summary metrics
  const recentSeven = useMemo(() => logs.slice(0, 7).reverse(), [logs]);
  const weekInfo = useMemo(() => getCurrentWeekInfoFrench(), []);
  const stats = useMemo(() => {
    if (logs.length === 0) {
      return { avgMin: 0, noSnoozeRate: 0, avgSolve: 0, totalNights: 0 };
    }
    const slice = logs.slice(0, 7);
    const avgMin = Math.round(slice.reduce((acc, l) => acc + l.durationMinutes, 0) / slice.length);
    const noSnooze = slice.filter((l) => l.snoozeCount === 0).length;
    const withMission = slice.filter((l) => l.missionSolveSeconds > 0);
    const avgSolve =
      withMission.length > 0
        ? Math.round(withMission.reduce((a, b) => a + b.missionSolveSeconds, 0) / withMission.length)
        : 0;
    return {
      avgMin,
      noSnoozeRate: Math.round((noSnooze / slice.length) * 100),
      avgSolve,
      totalNights: logs.length,
    };
  }, [logs]);

  const elapsedFormatted = useMemo(() => {
    const h = Math.floor(elapsedSec / 3600);
    const m = Math.floor((elapsedSec % 3600) / 60);
    const s = elapsedSec % 60;
    return `${h.toString().padStart(2, '0')}:${m.toString().padStart(2, '0')}:${s
      .toString()
      .padStart(2, '0')}`;
  }, [elapsedSec]);

  const activeAlarmsCount = alarms.filter((a) => a.enabled).length;
  const displayedMicLevel = nativeMode ? nativeMicLevel : webMicLevel;
  const liveClips = activeSession?.audioClips ?? [];

  const renderClipsList = (
    logId: string | 'active',
    dateStr: string,
    clips: SleepAudioClip[]
  ) => {
    if (!clips || clips.length === 0) return null;
    const isPlayingNight = clips.some((c) => c.id === playingClipId);

    return (
      <div className="mt-3 pt-3 border-t border-black/8 dark:border-white/8 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="inline-flex items-center gap-1.5 text-xs font-medium text-[#181816] dark:text-[#F4F3EF]">
            <Volume2 className="w-3.5 h-3.5 text-[var(--accent)]" />
            Bande son nocturne ({clips.length} extrait{clips.length > 1 ? 's' : ''})
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {clips.length > 1 && (
              <>
                <button
                  type="button"
                  onClick={() =>
                    isPlayingNight ? stopAudioPlayback() : handlePlayAllClips(clips)
                  }
                  className="min-h-[34px] px-3 rounded-md border border-black/15 dark:border-white/15 hover:border-[var(--accent)] text-xs font-medium inline-flex items-center gap-1.5 transition-colors"
                >
                  {isPlayingNight ? (
                    <>
                      <Pause className="w-3.5 h-3.5" />
                      Pause
                    </>
                  ) : (
                    <>
                      <Play className="w-3.5 h-3.5" />
                      Tout écouter
                    </>
                  )}
                </button>
                <button
                  type="button"
                  disabled={savingId === `night-${logId}`}
                  onClick={() => handleSaveEntireNight(logId, dateStr, clips)}
                  className="min-h-[34px] px-3 rounded-md bg-[var(--accent)] hover:opacity-90 text-[#FAF9F6] text-xs font-medium inline-flex items-center gap-1.5 transition-opacity disabled:opacity-50"
                >
                  <HardDriveDownload className="w-3.5 h-3.5" />
                  {savingId === `night-${logId}` ? 'Sauvegarde…' : 'Sauvegarder la nuit'}
                </button>
              </>
            )}
          </div>
        </div>

        <div className="divide-y divide-black/8 dark:divide-white/8 border-y border-black/8 dark:border-white/8">
          {clips.map((clip) => {
            const isPlaying = playingClipId === clip.id;
            const pct =
              isPlaying && playDuration > 0
                ? Math.min(100, Math.round((playCurrentTime / playDuration) * 100))
                : 0;

            return (
              <div
                key={clip.id}
                className={`py-2.5 flex items-center justify-between gap-3 transition-colors ${
                  isPlaying ? 'bg-[var(--accent-soft)] -mx-2 px-2 rounded-md' : ''
                }`}
              >
                <div className="flex items-center gap-3 min-w-0 flex-1">
                  <button
                    type="button"
                    onClick={() => playSingleClip(clip)}
                    aria-label={
                      isPlaying
                        ? `Mettre en pause l’extrait de ${clip.time}`
                        : `Écouter l’extrait de ${clip.time}`
                    }
                    className={`min-w-[38px] min-h-[38px] rounded-md flex items-center justify-center shrink-0 transition-colors ${
                      isPlaying
                        ? 'bg-[var(--accent)] text-[#FAF9F6]'
                        : 'border border-[var(--accent-border)] text-[var(--accent)] hover:bg-[var(--accent-soft)]'
                    }`}
                  >
                    {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                  </button>

                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                      <span className="font-mono-tabular font-semibold text-[#181816] dark:text-[#F4F3EF]">
                        {clip.time}
                      </span>
                      <span className="text-[#66645E] dark:text-[#9C9A92] font-mono-tabular">
                        {formatSecCompact(clip.durationSec)}
                      </span>
                      <span aria-hidden="true" className="text-[#66645E] dark:text-[#9C9A92]">
                        ·
                      </span>
                      <span className="text-[#66645E] dark:text-[#9C9A92] font-mono-tabular">
                        Pic {clip.peakLevel} %
                      </span>
                      {clip.savedToPhone && (
                        <span className="inline-flex items-center gap-1 text-[var(--accent)] font-medium">
                          <Check className="w-3 h-3" />
                          Sauvegardé
                        </span>
                      )}
                    </div>
                    <div
                      onClick={(e) => {
                        if (!isPlaying || !audioElRef.current || playDuration <= 0) {
                          playSingleClip(clip);
                          return;
                        }
                        const rect = e.currentTarget.getBoundingClientRect();
                        const ratio = Math.min(
                          1,
                          Math.max(0, (e.clientX - rect.left) / Math.max(1, rect.width))
                        );
                        audioElRef.current.currentTime = ratio * playDuration;
                        setPlayCurrentTime(ratio * playDuration);
                      }}
                      title="Cliquer pour écouter ou avancer dans l’extrait"
                      className="h-6 flex items-center gap-[2.5px] cursor-pointer pt-0.5"
                    >
                      {getClipWaveformBars(clip.id, clip.peakLevel).map((barH, idx, arr) => {
                        const barPos = ((idx + 1) / arr.length) * 100;
                        const filled = isPlaying && barPos <= pct;
                        return (
                          <span
                            key={idx}
                            className={`flex-1 rounded-full transition-opacity duration-100 bg-[var(--accent)] ${
                              filled ? 'opacity-100' : 'opacity-25'
                            }`}
                            style={{ height: `${barH}%` }}
                          />
                        );
                      })}
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  disabled={savingId === clip.id}
                  onClick={() => handleSaveSingleClip(logId, dateStr, clip)}
                  className="min-h-[36px] px-3 rounded-md border border-black/15 dark:border-white/15 hover:border-[var(--accent)] text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors disabled:opacity-50"
                >
                  <HardDriveDownload className="w-3.5 h-3.5" />
                  {savingId === clip.id
                    ? 'En cours…'
                    : clip.savedToPhone
                      ? 'Resauvegarder'
                      : 'Sauvegarder'}
                </button>
              </div>
            );
          })}
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-12">
      {/* Top 40/60 Asymmetric Split: Live Bedside Sleep Session vs Weekly Chart */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-start">
        {/* Left 5 cols (40%): Mode Nuit & Suivi en direct */}
        <section className="lg:col-span-5 space-y-6">
          <div className="border-b border-black/10 dark:border-white/10 pb-4">
            <h2 className="font-display text-2xl sm:text-3xl font-semibold text-balance">
              Mode de suivi nocturne
            </h2>
            <p className="mt-1.5 text-sm text-[#66645E] dark:text-[#9C9A92]">
              Enregistre les bruits et paroles nocturnes du lundi au dimanche, avec réécoute et sauvegarde sur le téléphone.
            </p>
          </div>

          {/* Xiaomi / Android overnight battery reliability warning if not yet exempted */}
          {nativeMode && !androidBatteryExempt && (
            <div className="py-3 px-4 rounded-lg border border-[var(--accent)]/40 bg-[var(--accent)]/5 flex flex-wrap items-center justify-between gap-3 text-xs">
              <span className="text-[#181816] dark:text-[#F4F3EF] leading-relaxed">
                Pour éviter que le téléphone coupe le suivi pendant la nuit, autorisez Éveil sans restriction batterie.
              </span>
              <button
                type="button"
                onClick={() => requestBatteryExemption()}
                className="min-h-[34px] px-3 rounded-md bg-[var(--accent)] text-[#FAF9F6] font-medium whitespace-nowrap"
              >
                Autoriser
              </button>
            </div>
          )}

          {activeSession ? (
            <div className="space-y-6 py-2">
              <div className="flex items-baseline justify-between">
                <span className="text-xs font-medium text-[var(--accent)]">
                  Suivi en cours · veille protégée
                </span>
                <span className="text-xs text-[#66645E] dark:text-[#9C9A92] font-mono-tabular">
                  Début{' '}
                  {new Date(activeSession.startedAt).toLocaleTimeString('fr-FR', {
                    hour: '2-digit',
                    minute: '2-digit',
                  })}
                </span>
              </div>

              <div className="font-mono-tabular text-5xl sm:text-6xl font-semibold tracking-tight">
                {elapsedFormatted}
              </div>

              {activeSession.micMonitoring && (
                <div className="space-y-2.5 pt-3 border-t border-black/8 dark:border-white/8">
                  <div className="flex items-center justify-between text-xs text-[#66645E] dark:text-[#9C9A92]">
                    <span>
                      {nativeMode && !androidMicGranted
                        ? 'Microphone en attente d’autorisation'
                        : nativeMode && nativeMicActive
                          ? 'Enregistrement micro actif (écran éteint OK)'
                          : 'Écoute micro active (seuil auto)'}
                    </span>
                    <span className="font-mono-tabular font-medium text-[#181816] dark:text-[#F4F3EF]">
                      {liveClips.length} bande{liveClips.length > 1 ? 's' : ''} ·{' '}
                      {activeSession.soundPeaks} pic{activeSession.soundPeaks > 1 ? 's' : ''}
                    </span>
                  </div>

                  {nativeMode && !androidMicGranted ? (
                    <button
                      type="button"
                      onClick={() => requestMicrophonePermission()}
                      className="min-h-[38px] px-3.5 rounded-md bg-[var(--accent)] text-[#FAF9F6] text-xs font-medium inline-flex items-center gap-1.5"
                    >
                      <Mic className="w-3.5 h-3.5" />
                      Autoriser le micro
                    </button>
                  ) : (
                    <div className="w-full h-1.5 bg-black/10 dark:bg-white/10 rounded-full overflow-hidden">
                      <div
                        className="h-full bg-[var(--accent)] transition-[width] duration-100"
                        style={{ width: `${displayedMicLevel}%` }}
                      />
                    </div>
                  )}

                  {renderClipsList(
                    'active',
                    new Date(activeSession.startedAt).toISOString().slice(0, 10),
                    liveClips
                  )}
                </div>
              )}

              {micError && (
                <p className="text-xs text-[var(--accent)]">{micError}</p>
              )}

              {!showEndConfirm ? (
                <div className="flex flex-wrap items-center gap-3 pt-2">
                  <button
                    type="button"
                    onClick={() => setShowEndConfirm(true)}
                    className="min-h-[46px] px-5 rounded-lg bg-[var(--accent)] hover:opacity-90 text-[#FAF9F6] text-sm font-medium inline-flex items-center gap-2 transition-opacity"
                  >
                    <Square className="w-4 h-4" />
                    Terminer et enregistrer
                  </button>
                  {activeSession.ambientSound && (
                    <button
                      type="button"
                      onClick={() => soundEngine.stopAmbient()}
                      className="min-h-[46px] px-4 rounded-lg border border-black/15 dark:border-white/15 text-sm font-medium hover:bg-black/5 dark:hover:bg-white/5 transition-colors"
                    >
                      Couper le fond sonore
                    </button>
                  )}
                </div>
              ) : (
                <div className="space-y-4 pt-4 border-t border-black/10 dark:border-white/10">
                  <p className="text-sm font-medium">Comment vous sentez-vous au réveil ?</p>
                  <div className="grid grid-cols-3 gap-2">
                    {(['reposé', 'correct', 'fatigué'] as const).map((q) => (
                      <button
                        key={q}
                        type="button"
                        onClick={() => setEndingQuality(q)}
                        className={`min-h-[42px] rounded-md text-xs font-medium capitalize transition-colors ${
                          endingQuality === q
                            ? 'bg-[var(--accent)] text-[#FAF9F6]'
                            : 'border border-black/12 dark:border-white/12 text-[#66645E] dark:text-[#9C9A92]'
                        }`}
                      >
                        {q}
                      </button>
                    ))}
                  </div>
                  <div className="flex items-center gap-2.5">
                    <button
                      type="button"
                      onClick={handleFinishSleep}
                      className="min-h-[44px] px-5 rounded-md bg-[var(--accent)] text-[#FAF9F6] text-sm font-medium"
                    >
                      Enregistrer la nuit
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowEndConfirm(false)}
                      className="min-h-[44px] px-4 rounded-md border border-black/15 dark:border-white/15 text-sm"
                    >
                      Continuer
                    </button>
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-5">
              {/* Ambient selector */}
              <div className="space-y-2.5">
                <span className="block text-xs font-medium text-[#66645E] dark:text-[#9C9A92]">
                  Ambiance d’endormissement
                </span>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setSelectedAmbient(null)}
                    style={
                      selectedAmbient === null
                        ? {
                            backgroundColor: 'var(--accent-soft)',
                            borderColor: 'var(--accent)',
                          }
                        : undefined
                    }
                    className={`min-h-[42px] px-3 rounded-md text-left text-xs font-medium border transition-colors ${
                      selectedAmbient === null
                        ? 'text-[var(--accent)]'
                        : 'border-black/12 dark:border-white/12 text-[#66645E] dark:text-[#9C9A92]'
                    }`}
                  >
                    Silence complet
                  </button>
                  {AMBIENT_SOUNDS.map((s) => (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() => setSelectedAmbient(s.id)}
                      style={
                        selectedAmbient === s.id
                          ? {
                              backgroundColor: 'var(--accent-soft)',
                              borderColor: 'var(--accent)',
                            }
                          : undefined
                      }
                      className={`min-h-[42px] px-3 rounded-md text-left text-xs font-medium border transition-colors ${
                        selectedAmbient === s.id
                          ? 'text-[var(--accent)]'
                          : 'border-black/12 dark:border-white/12 text-[#66645E] dark:text-[#9C9A92]'
                      }`}
                    >
                      {s.name}
                    </button>
                  ))}
                </div>
              </div>

              {selectedAmbient && (
                <div className="flex items-center justify-between text-xs">
                  <span className="text-[#66645E] dark:text-[#9C9A92]">Minuterie d’extinction</span>
                  <div className="flex items-center gap-1">
                    {[15, 30, 60, 0].map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => setAmbientTimerMin(m)}
                        className={`px-2.5 py-1 rounded font-medium transition-colors ${
                          ambientTimerMin === m
                            ? 'bg-[var(--accent)] text-[#FAF9F6]'
                            : 'border border-black/10 dark:border-white/10 text-[#66645E] dark:text-[#9C9A92]'
                        }`}
                      >
                        {m === 0 ? 'Continu' : `${m} min`}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div className="py-2.5 border-y border-black/8 dark:border-white/8 space-y-2.5">
                <label className="flex items-center justify-between gap-4 cursor-pointer">
                  <div className="flex items-center gap-2.5">
                    {micRequested ? (
                      <Mic className="w-4 h-4 text-[var(--accent)]" />
                    ) : (
                      <MicOff className="w-4 h-4 text-[#66645E] dark:text-[#9C9A92]" />
                    )}
                    <div>
                      <div className="text-sm font-medium">
                        Enregistrer la bande son nocturne
                      </div>
                      <div className="text-xs text-[#66645E] dark:text-[#9C9A92]">
                        Capture automatiquement voix & bruits (100 % local, réécoutable au réveil)
                      </div>
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={micRequested}
                    onChange={(e) => handleToggleMicOption(e.target.checked)}
                    className="w-5 h-5 accent-[var(--accent)] cursor-pointer shrink-0"
                  />
                </label>

                {micRequested && nativeMode && !androidMicGranted && (
                  <div className="flex items-center justify-between gap-3 pl-6 pt-1 text-xs">
                    <span className="text-[#66645E] dark:text-[#9C9A92]">
                      Autorisation micro Android requise
                    </span>
                    <button
                      type="button"
                      onClick={() => requestMicrophonePermission()}
                      className="min-h-[34px] px-3 rounded-md bg-[var(--accent)] text-[#FAF9F6] font-medium whitespace-nowrap"
                    >
                      Autoriser le micro
                    </button>
                  </div>
                )}

                {micError && (
                  <p className="text-xs text-[var(--accent)] pl-6">{micError}</p>
                )}
              </div>

              <div className="flex items-center justify-between gap-3 pt-1">
                <button
                  type="button"
                  onClick={handleLaunchSleep}
                  className="min-h-[48px] px-5 rounded-lg bg-[var(--accent)] hover:opacity-90 text-[#FAF9F6] text-sm font-medium inline-flex items-center gap-2 transition-opacity"
                >
                  <Moon className="w-4 h-4" />
                  Démarrer la nuit
                </button>
                <span className="text-xs text-[#66645E] dark:text-[#9C9A92]">
                  {activeAlarmsCount} alarme{activeAlarmsCount > 1 ? 's' : ''} armée
                  {activeAlarmsCount > 1 ? 's' : ''}
                </span>
              </div>
            </div>
          )}
        </section>

        {/* Right 7 cols (60%): Metrics + 7-Night SVG Bar Chart */}
        <section className="lg:col-span-7 lg:border-l border-black/10 dark:border-white/10 lg:pl-10 space-y-8">
          {/* 4-column unboxed metrics row */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-6 pb-6 border-b border-black/10 dark:border-white/10">
            <div>
              <div className="text-xs text-[#66645E] dark:text-[#9C9A92]">Durée moyenne</div>
              <div className="font-mono-tabular text-2xl font-semibold mt-1 text-[var(--accent)]">
                {formatDurationFrench(stats.avgMin)}
              </div>
            </div>
            <div>
              <div className="text-xs text-[#66645E] dark:text-[#9C9A92]">Réveils sans rappel</div>
              <div className="font-mono-tabular text-2xl font-semibold mt-1">
                {stats.noSnoozeRate} %
              </div>
            </div>
            <div>
              <div className="text-xs text-[#66645E] dark:text-[#9C9A92]">Temps de défi moyen</div>
              <div className="font-mono-tabular text-2xl font-semibold mt-1">
                {stats.avgSolve > 0 ? `${stats.avgSolve} s` : '—'}
              </div>
            </div>
            <div>
              <div className="text-xs text-[#66645E] dark:text-[#9C9A92]">Nuits cette semaine</div>
              <div className="font-mono-tabular text-2xl font-semibold mt-1">
                {stats.totalNights}
              </div>
            </div>
          </div>

          {/* 7-Night Sleep Bar Chart */}
          <div className="space-y-4">
            <div className="flex items-baseline justify-between">
              <h3 className="font-display text-xl font-semibold">Rythme de la semaine (lun. → dim.)</h3>
              <span className="text-xs text-[#66645E] dark:text-[#9C9A92]">Repère : 8 h 00</span>
            </div>

            {recentSeven.length === 0 ? (
              <p className="py-10 text-sm text-[#66645E] dark:text-[#9C9A92]">
                Aucune nuit enregistrée cette semaine. Lancez un suivi ou ajoutez une nuit manuellement.
              </p>
            ) : (
              <div className="w-full overflow-x-auto">
                <svg
                  viewBox="0 0 560 190"
                  className="w-full min-w-[360px] h-auto"
                  role="img"
                  aria-label="Graphique des durées de sommeil de la semaine"
                >
                  <line
                    x1="12"
                    y1="48"
                    x2="548"
                    y2="48"
                    stroke="var(--accent)"
                    strokeOpacity="0.34"
                    strokeDasharray="4 4"
                    strokeWidth="1"
                  />
                  <line
                    x1="12"
                    y1="154"
                    x2="548"
                    y2="154"
                    stroke="currentColor"
                    strokeOpacity="0.14"
                    strokeWidth="1"
                  />

                  {recentSeven.map((entry, idx) => {
                    const colWidth = 536 / Math.max(1, recentSeven.length);
                    const barWidth = Math.min(40, colWidth * 0.48);
                    const x = 12 + idx * colWidth + (colWidth - barWidth) / 2;
                    const hours = Math.min(10, entry.durationMinutes / 60);
                    const barHeight = Math.max(8, (hours / 10) * 132);
                    const y = 154 - barHeight;
                    const shortDay = new Date(`${entry.date}T12:00:00`).toLocaleDateString('fr-FR', {
                      weekday: 'short',
                    });
                    const barOpacity =
                      entry.quality === 'reposé' ? 0.94 : entry.quality === 'correct' ? 0.48 : 0.24;

                    return (
                      <g key={entry.id}>
                        <rect
                          x={x}
                          y={y}
                          width={barWidth}
                          height={barHeight}
                          rx="3"
                          fill="var(--accent)"
                          fillOpacity={barOpacity}
                        />
                        <text
                          x={x + barWidth / 2}
                          y={y - 7}
                          textAnchor="middle"
                          fontSize="11"
                          fill="currentColor"
                          fillOpacity="0.72"
                          className="font-mono-tabular"
                        >
                          {(entry.durationMinutes / 60).toFixed(1)}h
                        </text>
                        <text
                          x={x + barWidth / 2}
                          y="174"
                          textAnchor="middle"
                          fontSize="11"
                          fill="currentColor"
                          fillOpacity="0.58"
                        >
                          {shortDay}
                        </text>
                      </g>
                    );
                  })}
                </svg>
              </div>
            )}
          </div>
        </section>
      </div>

      {/* Full-Width Ruled Log Table & Audio Playback + Save to Phone */}
      <section className="border-t border-black/10 dark:border-white/10 pt-8 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h3 className="font-display text-2xl font-semibold">
              Journal & bandes son de la semaine
            </h3>
            <p className="text-xs text-[#66645E] dark:text-[#9C9A92] mt-1">
              {weekInfo.rangeLabel} · Suppression automatique le{' '}
              <strong className="text-[#181816] dark:text-[#F4F3EF]">
                {weekInfo.nextPurgeLabel}
              </strong>{' '}
              (les bandes sauvegardées sur votre téléphone dans{' '}
              <span className="font-mono-tabular">Musique/Eveil</span> sont conservées définitivement).
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={() => setShowManualForm((v) => !v)}
              className="min-h-[42px] px-4 rounded-md border border-black/15 dark:border-white/15 text-xs font-medium inline-flex items-center gap-1.5 hover:bg-black/5 dark:hover:bg-white/5 transition-colors"
            >
              <Plus className="w-3.5 h-3.5" />
              Ajouter une nuit
            </button>
            <button
              type="button"
              onClick={onExportHtml}
              className="min-h-[42px] px-4 rounded-md bg-[#181816] text-[#FAF9F6] dark:bg-[#F4F3EF] dark:text-[#141413] text-xs font-medium inline-flex items-center gap-1.5 hover:opacity-90 transition-opacity"
            >
              <Download className="w-3.5 h-3.5" />
              Exporter en eveil.html autonome
            </button>
          </div>
        </div>

        {showManualForm && (
          <form
            onSubmit={handleManualSubmit}
            className="p-4 bg-[#F2F0EA] dark:bg-[#1D1C1A] rounded-lg flex flex-wrap items-end gap-4"
          >
            <div>
              <label className="block text-xs text-[#66645E] dark:text-[#9C9A92] mb-1">
                Coucher
              </label>
              <input
                type="time"
                value={manualBed}
                onChange={(e) => setManualBed(e.target.value)}
                className="min-h-[40px] px-3 rounded border border-black/15 dark:border-white/15 bg-transparent font-mono-tabular text-sm"
              />
            </div>
            <div>
              <label className="block text-xs text-[#66645E] dark:text-[#9C9A92] mb-1">
                Réveil
              </label>
              <input
                type="time"
                value={manualWake}
                onChange={(e) => setManualWake(e.target.value)}
                className="min-h-[40px] px-3 rounded border border-black/15 dark:border-white/15 bg-transparent font-mono-tabular text-sm"
              />
            </div>
            <div>
              <label className="block text-xs text-[#66645E] dark:text-[#9C9A92] mb-1">
                Ressenti
              </label>
              <select
                value={manualQuality}
                onChange={(e) => setManualQuality(e.target.value as SleepLogEntry['quality'])}
                className="min-h-[40px] px-3 rounded border border-black/15 dark:border-white/15 bg-[#FAF9F6] dark:bg-[#141413] text-sm"
              >
                <option value="reposé">Reposé</option>
                <option value="correct">Correct</option>
                <option value="fatigué">Fatigué</option>
              </select>
            </div>
            <button
              type="submit"
              className="min-h-[40px] px-4 rounded-md bg-[var(--accent)] text-[#FAF9F6] text-xs font-medium"
            >
              Enregistrer
            </button>
          </form>
        )}

        {logs.length === 0 ? (
          <div className="border-y border-black/10 dark:border-white/10 py-10 text-center text-sm text-[#66645E] dark:text-[#9C9A92]">
            Aucune nuit enregistrée pour la semaine en cours.
          </div>
        ) : (
          <div className="divide-y divide-black/10 dark:divide-white/10 border-y border-black/10 dark:border-white/10">
            {logs.map((entry) => (
              <div key={entry.id} className="py-4 space-y-2 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
                    <span className="font-mono-tabular font-medium w-28 capitalize">
                      {new Date(`${entry.date}T12:00:00`).toLocaleDateString('fr-FR', {
                        weekday: 'short',
                        day: '2-digit',
                        month: 'short',
                      })}
                    </span>
                    <span className="font-mono-tabular text-base font-semibold">
                      {formatDurationFrench(entry.durationMinutes)}
                    </span>
                    <span className="text-xs text-[#66645E] dark:text-[#9C9A92] font-mono-tabular">
                      {entry.bedtime} → {entry.wakeTime}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-3 text-xs text-[#66645E] dark:text-[#9C9A92]">
                    <span className="capitalize text-[#181816] dark:text-[#F4F3EF] font-medium">
                      {entry.quality}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>
                      {MISSION_LABELS[entry.missionUsed].short}
                      {entry.missionSolveSeconds > 0 ? ` (${entry.missionSolveSeconds} s)` : ''}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>
                      {entry.snoozeCount === 0
                        ? 'Sans rappel'
                        : `${entry.snoozeCount} rappel${entry.snoozeCount > 1 ? 's' : ''}`}
                    </span>
                    {entry.soundPeaks > 0 && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="text-[var(--accent)] font-medium font-mono-tabular">
                          {entry.soundPeaks} pic{entry.soundPeaks > 1 ? 's' : ''}
                        </span>
                      </>
                    )}
                    <button
                      type="button"
                      onClick={() => onDeleteLog(entry.id)}
                      aria-label="Supprimer cette entrée"
                      className="min-w-[36px] min-h-[36px] flex items-center justify-center rounded hover:text-[var(--accent)] transition-colors"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                {/* Recorded audio clips with Play/Pause & Save to phone */}
                {entry.audioClips && entry.audioClips.length > 0
                  ? renderClipsList(entry.id, entry.date, entry.audioClips)
                  : entry.soundEvents &&
                    entry.soundEvents.length > 0 && (
                      <div className="text-xs text-[#66645E] dark:text-[#9C9A92] font-mono-tabular pl-0 sm:pl-32">
                        Pics détectés :{' '}
                        {entry.soundEvents
                          .slice(0, 6)
                          .map((ev) => `${ev.time} (${ev.level} %)`)
                          .join(' · ')}
                      </div>
                    )}
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
};
