export type DayOfWeek = 0 | 1 | 2 | 3 | 4 | 5 | 6; // 0 = Dimanche, 1 = Lundi ... 6 = Samedi

export type MissionType =
  | 'none'
  | 'math'
  | 'memory'
  | 'shake'
  | 'typing'
  | 'photo';

export type MissionDifficulty = 'easy' | 'medium' | 'hard';

export type ConcreteRingtoneId =
  | 'aube-carillon'
  | 'braun-bip'
  | 'sirene-intense'
  | 'clairiere'
  | 'radar-pulse'
  | 'cloche-bronze'
  | 'fanfare-matin'
  | 'gouttes-cristal'
  | 'marimba-soleil'
  | 'chant-oiseaux'
  | 'klaxon-digital'
  | 'harpe-zen'
  | 'tambours-aube'
  | 'boite-musique'
  | 'laser-arcade';

/** 'aleatoire' = une sonnerie concrète est tirée au hasard au moment où le réveil sonne. */
export type RingtoneId = ConcreteRingtoneId | 'aleatoire';

export type AmbientSoundId =
  | 'pluie-douce'
  | 'bruit-brun'
  | 'vent-nuit'
  | 'bourdon-chaud';

export interface Alarm {
  id: string;
  time: string; // "HH:MM"
  label: string;
  enabled: boolean;
  days: DayOfWeek[]; // Empty = one-time alarm
  mission: MissionType;
  difficulty: MissionDifficulty;
  ringtone: RingtoneId;
  volume: number; // 0.2 to 1.0
  crescendo: boolean;
  snoozeMinutes: number; // 0 = disabled
  maxSnoozes: number; // 0 = unlimited, else 1..5
  wakeUpCheck: boolean; // Alarmy Wake-Up Check after dismissal
  wakeUpCheckDelayMin: number; // Minutes after dismissal before check triggers
  watchVibration?: boolean; // Relay vibration pulses to Amazfit / Garmin / Samsung / Wear OS smartwatches
  photoTargetColor?: string; // Optional reference color/label for photo/code mission
}

export interface RingtoneMeta {
  id: RingtoneId;
  name: string;
  character: string;
  intensity: 'Douce' | 'Modérée' | 'Forte' | 'Surprise';
  tempoLabel: string;
}

export interface AmbientSoundMeta {
  id: AmbientSoundId;
  name: string;
  description: string;
}

export interface SoundPeakEvent {
  time: string; // HH:MM
  level: number; // 0..100
}

export interface SleepAudioClip {
  id: string;
  fileName: string;
  relativePath?: string; // Native Android internal storage path under sleep_clips/
  url: string; // Playable URL (Android WebViewAssetLoader or Web blob/data URL)
  time: string; // HH:MM
  durationSec: number;
  peakLevel: number;
  weekKey: string; // Monday YYYY-MM-DD of recording week
  savedToPhone?: boolean;
  savedLocation?: string;
}

export interface SleepLogEntry {
  id: string;
  date: string; // YYYY-MM-DD
  weekKey?: string; // Monday YYYY-MM-DD (Lundi -> Dimanche cycle)
  bedtime: string; // HH:MM
  wakeTime: string; // HH:MM
  durationMinutes: number;
  quality: 'reposé' | 'correct' | 'fatigué';
  missionUsed: MissionType;
  missionSolveSeconds: number;
  snoozeCount: number;
  soundPeaks: number; // Detected sound events during tracked sleep
  soundEvents?: SoundPeakEvent[];
  audioClips?: SleepAudioClip[];
  notes?: string;
}

export interface ActiveSleepSession {
  startedAt: number; // epoch ms
  targetWakeTime: string | null;
  ambientSound: AmbientSoundId | null;
  micMonitoring: boolean;
  soundPeaks: number;
  soundEvents?: SoundPeakEvent[];
  audioClips?: SleepAudioClip[];
}

export interface ActiveSnooze {
  alarmId: string;
  alarmLabel: string;
  resumeAt: number; // epoch ms
  snoozeCount: number;
}

export interface PendingWakeUpCheck {
  alarmId: string;
  alarmLabel: string;
  checkAt: number; // epoch ms when modal opens
  ringtone: RingtoneId;
  volume: number;
}

export type AppTab = 'alarms' | 'missions' | 'tracking' | 'sounds' | 'options';
