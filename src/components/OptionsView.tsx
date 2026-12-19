import React, { useEffect, useState } from 'react';
import { FREE_CHANGE_HOURS, LOCK_WINDOW_OPTIONS } from '../utils/alarmGuard';
import { PinPad, PinSetup } from './PinPad';
import {
  Check,
  ChevronDown,
  Download,
  Monitor,
  Moon,
  Palette,
  RefreshCw,
  Shield,
  Smartphone,
  Sun,
  Volume2,
  Watch,
} from 'lucide-react';
import {
  AndroidPermissionStatus,
  AndroidUpdateStatus,
  AntiCheatConfig,
  checkAndroidUpdates,
  getAndroidPermissions,
  installAndroidUpdate,
  isAndroidApk,
  removeAndroidDeviceAdmin,
  requestAndroidDeviceAdmin,
  requestBatteryExemption,
  requestExactAlarmPermission,
  requestFullScreenIntentPermission,
  requestInstallPackagesPermission,
  requestMicrophonePermission,
  requestNotificationPermission,
  requestOverlayPermission,
  setAndroidAutoUpdateConfig,
  testNativeWatchVibration,
} from '../native/androidBridge';
import { ACCENT_PALETTES, AccentPaletteId, ThemeMode } from '../data/themes';

interface OptionsViewProps {
  themeMode: ThemeMode;
  onChangeThemeMode: (mode: ThemeMode) => void;
  accentPalette: AccentPaletteId;
  onChangeAccentPalette: (palette: AccentPaletteId) => void;
  antiCheat: AntiCheatConfig;
  onChangeAntiCheat: (next: AntiCheatConfig) => void;
  updateStatus: AndroidUpdateStatus | null;
  webAutoUpdate: boolean;
  webRepo: string;
  onChangeWebAutoUpdate: (enabled: boolean, repo: string) => void;
  onNotify: (msg: string) => void;
  lockWindowMin: number;
  onChangeLockWindow: (minutes: number) => void;
  alarmVolume: number;
  onChangeAlarmVolume: (volume: number) => void;
  guardPin: string | null;
  onChangeGuardPin: (pin: string) => void;
}

interface SwitchControlProps {
  checked: boolean;
  onChange: () => void;
  label: string;
  disabled?: boolean;
}

const SwitchControl: React.FC<SwitchControlProps> = ({ checked, onChange, label, disabled }) => (
  <button
    type="button"
    role="switch"
    aria-checked={checked}
    aria-label={label}
    disabled={disabled}
    onClick={onChange}
    className={`relative shrink-0 w-12 h-7 rounded-full transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)] ${
      disabled ? 'opacity-40 cursor-not-allowed' : 'cursor-pointer'
    } ${checked ? 'bg-[var(--accent)]' : 'bg-black/15 dark:bg-white/18'}`}
  >
    <span
      className={`block w-5 h-5 rounded-full bg-[#FAF9F6] transition-transform duration-150 ${
        checked ? 'translate-x-6' : 'translate-x-1'
      }`}
    />
  </button>
);

const SECTION_IDS = [
  'apparence',
  'protection-sonnerie',
  'volume',
  'protection-reveils',
  'maj',
  'autorisations',
] as const;
const OPEN_KEY = 'eveil_options_open_v1';

interface SectionProps {
  id: string;
  icon: React.ReactNode;
  title: string;
  isOpen: boolean;
  onToggle: (id: string) => void;
  children: React.ReactNode;
}

const Section: React.FC<SectionProps> = ({ id, icon, title, isOpen, onToggle, children }) => (
  <section className="space-y-4">
    <button
      type="button"
      onClick={() => onToggle(id)}
      aria-expanded={isOpen}
      className="w-full min-h-[44px] flex items-center justify-between gap-2 text-xs font-medium text-[var(--accent)] border-b border-black/10 dark:border-white/10"
    >
      <span className="inline-flex items-center gap-2">
        {icon}
        {title}
      </span>
      <ChevronDown className={`w-4 h-4 transition-transform ${isOpen ? 'rotate-180' : ''}`} />
    </button>
    {isOpen && children}
  </section>
);

export const OptionsView: React.FC<OptionsViewProps> = ({
  themeMode,
  onChangeThemeMode,
  accentPalette,
  onChangeAccentPalette,
  antiCheat,
  onChangeAntiCheat,
  lockWindowMin,
  onChangeLockWindow,
  alarmVolume,
  onChangeAlarmVolume,
  guardPin,
  onChangeGuardPin,
  updateStatus,
  webAutoUpdate,
  webRepo,
  onChangeWebAutoUpdate,
  onNotify,
}) => {
  const nativeMode = isAndroidApk();
  // Sections repliables : tout replié par défaut (mode compact), choix mémorisé
  const [openIds, setOpenIds] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem(OPEN_KEY);
      const arr = raw ? JSON.parse(raw) : [];
      return Array.isArray(arr) ? arr.filter((x) => typeof x === 'string') : [];
    } catch {
      return [];
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem(OPEN_KEY, JSON.stringify(openIds));
    } catch {
      /* stockage indisponible */
    }
  }, [openIds]);
  const isOpen = (id: string) => openIds.includes(id);
  const toggle = (id: string) =>
    setOpenIds((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]));
  const allOpen = openIds.length >= SECTION_IDS.length;
  const [volumeDraft, setVolumeDraft] = useState(alarmVolume);
  useEffect(() => setVolumeDraft(alarmVolume), [alarmVolume]);
  const commitVolume = () => {
    if (Math.abs(volumeDraft - alarmVolume) > 0.001) onChangeAlarmVolume(volumeDraft);
  };
  const [perms, setPerms] = useState<AndroidPermissionStatus | null>(() => getAndroidPermissions());
  const [watchTestSent, setWatchTestSent] = useState(false);
  // PIN change flow: check the current code first, then choose the new one
  const [pinStep, setPinStep] = useState<'idle' | 'verify' | 'setup'>('idle');

  const effectiveAutoUpdate = nativeMode
    ? (updateStatus?.autoUpdateEnabled ?? true)
    : webAutoUpdate;

  const [repoInput, setRepoInput] = useState<string>(() =>
    nativeMode ? (updateStatus?.repoOverride || updateStatus?.defaultRepo || '') : webRepo
  );

  useEffect(() => {
    if (nativeMode && updateStatus) {
      const nextRepo = updateStatus.repoOverride || updateStatus.defaultRepo || '';
      if (nextRepo && !repoInput) {
        setRepoInput(nextRepo);
      }
    }
  }, [nativeMode, updateStatus, repoInput]);

  useEffect(() => {
    if (!nativeMode) return;
    const refresh = () => setPerms(getAndroidPermissions());
    window.addEventListener('eveil-android-permissions-updated', refresh);
    window.addEventListener('focus', refresh);
    return () => {
      window.removeEventListener('eveil-android-permissions-updated', refresh);
      window.removeEventListener('focus', refresh);
    };
  }, [nativeMode]);

  const deviceAdminActive = Boolean(perms?.deviceAdmin);

  const handleToggleAutoUpdate = () => {
    const next = !effectiveAutoUpdate;
    if (nativeMode) {
      setAndroidAutoUpdateConfig(next, '');
      onNotify(
        next
          ? 'Téléchargement automatique des mises à jour activé.'
          : 'Téléchargement automatique des mises à jour désactivé.'
      );
    } else {
      onChangeWebAutoUpdate(next, repoInput.trim());
    }
  };

  const handleSaveRepo = () => {
    const cleaned = repoInput
      .trim()
      .replace(/^https?:\/\/github\.com\//i, '')
      .replace(/\.git$/i, '')
      .replace(/^\/+|\/+$/g, '');
    setRepoInput(cleaned);
    if (nativeMode) {
      onNotify('Le dépôt des mises à jour est fixé dans l’application.');
    } else {
      onChangeWebAutoUpdate(effectiveAutoUpdate, cleaned);
      onNotify('Dépôt GitHub enregistré.');
    }
  };

  const handleCheckUpdateNow = () => {
    if (!nativeMode) {
      onNotify('La vérification et le téléchargement automatique fonctionnent dans l’APK Android.');
      return;
    }
    setAndroidAutoUpdateConfig(effectiveAutoUpdate, '');
    checkAndroidUpdates(true);
  };

  const permissionRows = [
    {
      key: 'overlay',
      title: 'Afficher au-dessus des autres applications',
      detail:
        'SYSTEM_ALERT_WINDOW · Ouvre le défi de réveil par-dessus toutes les apps et ramène Éveil au premier plan.',
      granted: perms?.overlay ?? false,
      action: requestOverlayPermission,
    },
    {
      key: 'exactAlarm',
      title: 'Alarmes et rappels exacts',
      detail:
        'SCHEDULE_EXACT_ALARM · Garantit le déclenchement à la seconde près via AlarmManager.',
      granted: perms?.exactAlarm ?? false,
      action: requestExactAlarmPermission,
    },
    {
      key: 'battery',
      title: 'Rester actif sans restriction batterie',
      detail:
        'IGNORE_BATTERY_OPTIMIZATIONS · Empêche Android de mettre Éveil en veille pendant la nuit.',
      granted: perms?.battery ?? false,
      action: requestBatteryExemption,
    },
    {
      key: 'notifications',
      title: 'Notifications & montre connectée',
      detail:
        'POST_NOTIFICATIONS · Maintient le service d’alarme prioritaire et les vibrations montre.',
      granted: perms?.notifications ?? false,
      action: requestNotificationPermission,
    },
    {
      key: 'fullScreenIntent',
      title: 'Alarmes en plein écran (écran verrouillé)',
      detail:
        'USE_FULL_SCREEN_INTENT · Affiche directement l’écran de réveil par-dessus l’écran verrouillé (Android 14+).',
      granted: perms?.fullScreenIntent ?? true,
      action: requestFullScreenIntentPermission,
    },
    {
      key: 'microphone',
      title: 'Microphone (suivi nocturne)',
      detail:
        'RECORD_AUDIO · Enregistre localement les bruits et paroles nocturnes même écran éteint.',
      granted: perms?.microphone ?? false,
      action: requestMicrophonePermission,
    },
    {
      key: 'install',
      title: 'Installer les mises à jour APK',
      detail:
        'REQUEST_INSTALL_PACKAGES · Autorise Éveil à lancer directement l’installation après téléchargement depuis GitHub.',
      granted: perms?.canInstallPackages ?? false,
      action: requestInstallPackagesPermission,
    },
  ];

  const isCheckingOrDownloading =
    updateStatus?.state === 'checking' || updateStatus?.state === 'downloading';

  const currentPaletteMeta =
    ACCENT_PALETTES.find((p) => p.id === accentPalette) ?? ACCENT_PALETTES[0];

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-14 items-start">
      {/* Left Column (4 cols): Editorial Anchor & Live Runtime Summary */}
      <aside className="lg:col-span-4 space-y-6 lg:sticky lg:top-24">
        <div className="space-y-2">
          <p className="text-xs font-medium text-[var(--accent)]">
            {nativeMode ? 'Application Android (.apk)' : 'Configuration & APK Android'}
          </p>
          <h1 className="font-display text-3xl sm:text-4xl font-semibold tracking-tight">
            Options
          </h1>
          <p className="text-sm text-[#66645E] dark:text-[#9C9A92] leading-relaxed">
            Personnalisez le thème et la teinte de l’interface, verrouillez vos alarmes et gérez les mises à jour automatiques.
          </p>
        </div>

        <div className="border-t border-black/10 dark:border-white/10 pt-5 space-y-3 text-xs">
          <div className="flex items-center justify-between">
            <span className="text-[#66645E] dark:text-[#9C9A92]">Thème & couleur</span>
            <span className="font-medium inline-flex items-center gap-1.5">
              <span
                className="w-2.5 h-2.5 rounded-full inline-block shrink-0"
                style={{ backgroundColor: 'var(--accent)' }}
              />
              {themeMode === 'light' ? 'Clair' : themeMode === 'dark' ? 'Sombre' : 'Auto'} ·{' '}
              {currentPaletteMeta.label}
            </span>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-[#66645E] dark:text-[#9C9A92]">Version installée</span>
            <span className="font-mono-tabular font-medium">
              {nativeMode && updateStatus
                ? `v${updateStatus.currentVersionName} (#${updateStatus.currentVersionCode})`
                : 'Aperçu web'}
            </span>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-[#66645E] dark:text-[#9C9A92]">Volume Alarme</span>
            <span className="font-mono-tabular font-medium text-[var(--accent)]">
              {nativeMode && perms ? `${perms.alarmVolumePercent} %` : 'Flux USAGE_ALARM'}
            </span>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-[#66645E] dark:text-[#9C9A92]">Protections actives</span>
            <span className="font-mono-tabular font-medium">
              {[
                antiCheat.preventVolumeDown,
                antiCheat.preventAppExit,
                deviceAdminActive,
              ].filter(Boolean).length}{' '}
              / 3
            </span>
          </div>
        </div>
      </aside>

      {/* Right Column (8 cols): Clean Ruled Sections */}
      <div className="lg:col-span-8 space-y-6">
        <div className="flex gap-2" role="group" aria-label="Affichage des options">
          <button
            type="button"
            onClick={() => setOpenIds([...SECTION_IDS])}
            aria-pressed={allOpen}
            className={`min-h-[40px] px-4 rounded-md border text-xs font-medium ${
              allOpen
                ? 'bg-[var(--accent)] text-[#FAF9F6] border-transparent'
                : 'border-black/15 dark:border-white/15'
            }`}
          >
            Tout voir
          </button>
          <button
            type="button"
            onClick={() => setOpenIds([])}
            aria-pressed={openIds.length === 0}
            className={`min-h-[40px] px-4 rounded-md border text-xs font-medium ${
              openIds.length === 0
                ? 'bg-[var(--accent)] text-[#FAF9F6] border-transparent'
                : 'border-black/15 dark:border-white/15'
            }`}
          >
            Compact
          </button>
        </div>
        {/* SECTION 1: Apparence & Couleurs (Clair / Sombre / Auto + 2 Homme + 2 Femme) */}
        <Section id="apparence" icon={<Palette className="w-4 h-4" />} title="Apparence & thèmes" isOpen={isOpen('apparence')} onToggle={toggle}>

          <div className="divide-y divide-black/10 dark:divide-white/10 border-y border-black/10 dark:border-white/10">
            {/* Mode Clair / Sombre / Auto */}
            <div className="py-5 space-y-3">
              <div>
                <div className="text-base font-medium">Mode d’affichage</div>
                <p className="text-xs text-[#66645E] dark:text-[#9C9A92] mt-0.5">
                  Choisissez entre clair, sombre ou synchronisation automatique avec votre téléphone.
                </p>
              </div>
              <div
                role="group"
                aria-label="Choix du thème"
                className="grid grid-cols-3 gap-1 p-1 rounded-lg bg-[var(--bg-subtle)] max-w-md"
              >
                {(
                  [
                    { id: 'light', label: 'Clair', icon: <Sun className="w-4 h-4" /> },
                    { id: 'dark', label: 'Sombre', icon: <Moon className="w-4 h-4" /> },
                    { id: 'system', label: 'Auto', icon: <Monitor className="w-4 h-4" /> },
                  ] as const
                ).map((opt) => {
                  const selected = themeMode === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => onChangeThemeMode(opt.id)}
                      aria-pressed={selected}
                      className={`min-h-[42px] px-3 rounded-md text-xs font-medium inline-flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors ${
                        selected
                          ? 'bg-[var(--accent)] text-[#FAF9F6]'
                          : 'text-[#66645E] dark:text-[#9C9A92] hover:text-[#181816] dark:hover:text-[#F4F3EF]'
                      }`}
                    >
                      {opt.icon}
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Couleurs harmonisées (sans étiquette de genre) */}
            <div className="py-5 space-y-4">
              <div>
                <div className="text-base font-medium">Palette de couleurs</div>
                <p className="text-xs text-[#66645E] dark:text-[#9C9A92] mt-0.5">
                  Harmonise subtilement le fond, les surfaces, le cadran horloger, les graphiques et les contrôles actifs.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                {ACCENT_PALETTES.map((palette) => {
                  const selected = accentPalette === palette.id;
                  return (
                    <button
                      key={palette.id}
                      type="button"
                      onClick={() => onChangeAccentPalette(palette.id)}
                      aria-pressed={selected}
                      style={
                        selected
                          ? {
                              backgroundColor: 'var(--accent-soft)',
                              borderColor: 'var(--accent)',
                            }
                          : undefined
                      }
                      className={`min-h-[44px] px-3.5 rounded-lg border text-xs font-medium inline-flex items-center gap-2.5 transition-colors ${
                        selected
                          ? 'text-[#181816] dark:text-[#F4F3EF]'
                          : 'border-black/12 dark:border-white/12 text-[#66645E] dark:text-[#9C9A92] hover:border-black/30 dark:hover:border-white/30'
                      }`}
                    >
                      <span
                        className="w-4 h-4 rounded-full shrink-0 flex items-center justify-center ring-2 ring-black/5 dark:ring-white/10"
                        style={{ backgroundColor: palette.dark.accent }}
                      >
                        {selected && <Check className="w-2.5 h-2.5 text-[#FAF9F6]" />}
                      </span>
                      <span>{palette.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </Section>

        {/* SECTION 2: Anti-Cheat Protections */}
        <Section id="protection-sonnerie" icon={<Shield className="w-4 h-4" />} title="Protection pendant la sonnerie" isOpen={isOpen('protection-sonnerie')} onToggle={toggle}>
          <div className="divide-y divide-black/10 dark:divide-white/10 border-y border-black/10 dark:border-white/10">
            <div className="py-5 flex items-center justify-between gap-6">
              <div className="min-w-0 space-y-1">
                <div className="text-base font-medium">Empêcher de baisser le son</div>
                <p className="text-xs text-[#66645E] dark:text-[#9C9A92] leading-relaxed">
                  Bloque les boutons Volume − et Muet du smartphone et maintient le niveau sonore du canal Alarme jusqu’à la résolution du défi.
                </p>
              </div>
              <SwitchControl
                checked={antiCheat.preventVolumeDown}
                label="Empêcher de baisser le son"
                onChange={() =>
                  onChangeAntiCheat({
                    ...antiCheat,
                    preventVolumeDown: !antiCheat.preventVolumeDown,
                  })
                }
              />
            </div>

            <div className="py-5 flex items-center justify-between gap-6">
              <div className="min-w-0 space-y-1">
                <div className="text-base font-medium">Empêcher de quitter l’application</div>
                <p className="text-xs text-[#66645E] dark:text-[#9C9A92] leading-relaxed">
                  Bloque le bouton Retour et ramène automatiquement Éveil au premier plan si vous tentez de revenir à l’accueil ou de fermer l’app (nécessite « Afficher au-dessus des autres applications »).
                </p>
              </div>
              <SwitchControl
                checked={antiCheat.preventAppExit}
                label="Empêcher de quitter l’application"
                onChange={() =>
                  onChangeAntiCheat({
                    ...antiCheat,
                    preventAppExit: !antiCheat.preventAppExit,
                  })
                }
              />
            </div>

            <div className="py-5 flex items-center justify-between gap-6">
              <div className="min-w-0 space-y-1">
                <div className="text-base font-medium">
                  Empêcher de désinstaller ou désactiver l’app
                </div>
                <p className="text-xs text-[#66645E] dark:text-[#9C9A92] leading-relaxed">
                  Active la protection Administrateur d’appareil Android pour bloquer la désinstallation ou la désactivation forcée. Vous pourrez la désactiver ici à tout moment hors sonnerie.
                </p>
              </div>
              {nativeMode ? (
                <SwitchControl
                  checked={deviceAdminActive}
                  label="Empêcher de désinstaller ou désactiver l’app"
                  onChange={() => {
                    if (deviceAdminActive) {
                      removeAndroidDeviceAdmin();
                      onNotify('Protection anti-désinstallation désactivée.');
                    } else {
                      requestAndroidDeviceAdmin();
                    }
                  }}
                />
              ) : (
                <span className="text-xs text-[#66645E] dark:text-[#9C9A92] whitespace-nowrap shrink-0">
                  Sur APK Android
                </span>
              )}
            </div>
          </div>
        </Section>

        {/* SECTION 2a: Volume des sonneries */}
        <Section id="volume" icon={<Volume2 className="w-4 h-4" />} title="Volume des sonneries" isOpen={isOpen('volume')} onToggle={toggle}>
          <div className="border-y border-black/10 dark:border-white/10 py-5 space-y-3">
            <div className="flex items-center justify-between gap-6">
              <div className="text-base font-medium">Volume de toutes les alarmes</div>
              <span className="font-mono-tabular font-medium text-[var(--accent)]">
                {Math.round(volumeDraft * 100)} %
              </span>
            </div>
            <input
              type="range"
              min={0.2}
              max={1}
              step={0.05}
              value={volumeDraft}
              onChange={(e) => setVolumeDraft(Number(e.target.value))}
              onPointerUp={commitVolume}
              onTouchEnd={commitVolume}
              onKeyUp={commitVolume}
              onBlur={commitVolume}
              aria-label="Volume de toutes les alarmes"
              className="w-full accent-[var(--accent)]"
            />
            <p className="text-xs text-[#66645E] dark:text-[#9C9A92] leading-relaxed">
              Ce réglage s’applique à toutes vos alarmes, y compris celles déjà créées, et aux
              prochaines. Vous pouvez toujours ajuster une alarme seule dans sa fiche.
            </p>
          </div>
        </Section>

        {/* SECTION 2b: Alarm deactivation protection */}
        <Section id="protection-reveils" icon={<Shield className="w-4 h-4" />} title="Protection contre la désactivation des réveils" isOpen={isOpen('protection-reveils')} onToggle={toggle}>
          <div className="border-y border-black/10 dark:border-white/10 py-5 space-y-4">
            <ul className="text-xs text-[#66645E] dark:text-[#9C9A92] leading-relaxed space-y-1.5 list-disc pl-4">
              <li>
                Quand un réveil sonne, les réveils programmés dans les {lockWindowMin} minutes suivantes sont
                verrouillés : pour les désactiver, les modifier ou les supprimer, il faut votre code PIN.
              </li>
              <li>
                Moins de {FREE_CHANGE_HOURS} h avant la sonnerie, désactiver, modifier l’heure ou supprimer un réveil
                demande aussi le code PIN.
              </li>
              <li>Plus de {FREE_CHANGE_HOURS} h avant, les réveils se modifient librement.</li>
            </ul>
            <div className="flex items-center justify-between gap-6">
              <div className="text-base font-medium">Durée du verrou après une sonnerie</div>
              <select
                value={lockWindowMin}
                onChange={(e) => onChangeLockWindow(Number(e.target.value))}
                aria-label="Durée du verrou après une sonnerie"
                className="min-h-[40px] px-3 rounded-md border border-black/12 dark:border-white/12 bg-transparent text-sm font-mono-tabular"
              >
                {LOCK_WINDOW_OPTIONS.map((m) => (
                  <option key={m} value={m}>
                    {m} min
                  </option>
                ))}
              </select>
            </div>
            <div className="flex items-center justify-between gap-6">
              <div className="min-w-0 space-y-1">
                <div className="text-base font-medium">Code PIN de déblocage</div>
                <div className="text-xs text-[#66645E] dark:text-[#9C9A92]">
                  {guardPin
                    ? `Défini (${guardPin.length} chiffres).`
                    : 'Pas encore défini : il sera demandé la première fois qu’un réveil est bloqué.'}
                </div>
              </div>
              {pinStep === 'idle' && (
                <button
                  type="button"
                  onClick={() => setPinStep(guardPin ? 'verify' : 'setup')}
                  className="min-h-[40px] px-4 rounded-md border border-black/12 dark:border-white/12 text-sm font-medium shrink-0"
                >
                  {guardPin ? 'Changer' : 'Créer'}
                </button>
              )}
            </div>
            {pinStep !== 'idle' && (
              <div className="max-w-xs mx-auto space-y-3">
                {pinStep === 'verify' ? (
                  <PinPad
                    title="Entrez le code actuel"
                    submitLabel="Continuer"
                    onSubmit={(pin) => {
                      if (pin !== guardPin) return 'Code incorrect.';
                      setPinStep('setup');
                      return null;
                    }}
                  />
                ) : (
                  <PinSetup
                    onDone={(pin) => {
                      onChangeGuardPin(pin);
                      setPinStep('idle');
                    }}
                  />
                )}
                <button
                  type="button"
                  onClick={() => setPinStep('idle')}
                  className="w-full min-h-[40px] rounded-lg border border-black/12 dark:border-white/12 text-sm font-medium"
                >
                  Annuler
                </button>
              </div>
            )}
          </div>
        </Section>

        {/* SECTION 3: Automatic GitHub APK Updates */}
        <Section id="maj" icon={<Download className="w-4 h-4" />} title="Mise à jour automatique (GitHub)" isOpen={isOpen('maj')} onToggle={toggle}>

          <div className="divide-y divide-black/10 dark:divide-white/10 border-y border-black/10 dark:border-white/10">
            <div className="py-5 flex items-center justify-between gap-6">
              <div className="min-w-0 space-y-1">
                <div className="text-base font-medium">
                  Télécharger automatiquement les mises à jour APK
                </div>
                <p className="text-xs text-[#66645E] dark:text-[#9C9A92] leading-relaxed">
                  À l’ouverture de l’application, Éveil vérifie la dernière release GitHub, télécharge automatiquement le nouvel APK et ouvre l’écran de mise à jour.
                </p>
              </div>
              <SwitchControl
                checked={effectiveAutoUpdate}
                label="Télécharger automatiquement les mises à jour APK"
                onChange={handleToggleAutoUpdate}
              />
            </div>

            <div className="py-5 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-end gap-3">
                <label className="flex-1 space-y-1.5">
                  <span className="block text-xs text-[#66645E] dark:text-[#9C9A92]">
                    Dépôt GitHub source (fixé à la compilation)
                  </span>
                  <input
                    type="text"
                    value={repoInput}
                    onChange={(e) => setRepoInput(e.target.value)}
                    onBlur={handleSaveRepo}
                    readOnly={nativeMode}
                    placeholder="utilisateur/depot"
                    className="w-full min-h-[42px] px-3 rounded-md bg-transparent border border-black/15 dark:border-white/15 text-sm font-mono-tabular focus:outline-none focus:border-[var(--accent)]"
                  />
                </label>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={isCheckingOrDownloading}
                    onClick={handleCheckUpdateNow}
                    className="min-h-[42px] px-4 rounded-md border border-black/15 dark:border-white/15 hover:border-[var(--accent)] text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap transition-colors disabled:opacity-50"
                  >
                    <RefreshCw
                      className={`w-3.5 h-3.5 ${isCheckingOrDownloading ? 'animate-spin' : ''}`}
                    />
                    {isCheckingOrDownloading ? 'En cours…' : 'Vérifier maintenant'}
                  </button>

                  {nativeMode && updateStatus?.hasDownloadedApk && (
                    <button
                      type="button"
                      onClick={() => installAndroidUpdate()}
                      className="min-h-[42px] px-4 rounded-md bg-[var(--accent)] hover:opacity-90 text-[#FAF9F6] text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap transition-opacity"
                    >
                      <Download className="w-3.5 h-3.5" />
                      Installer v{updateStatus.latestVersionName}
                    </button>
                  )}
                </div>
              </div>

              {nativeMode && updateStatus && updateStatus.message && (
                <div className="space-y-2 pt-1">
                  <div className="flex items-center justify-between gap-4 text-xs">
                    <span
                      className={
                        updateStatus.state === 'error'
                          ? 'text-[var(--accent)]'
                          : 'text-[#66645E] dark:text-[#9C9A92]'
                      }
                    >
                      {updateStatus.message}
                    </span>
                    {updateStatus.state === 'downloading' && updateStatus.progress > 0 && (
                      <span className="font-mono-tabular font-medium">
                        {updateStatus.progress} %
                      </span>
                    )}
                  </div>
                  {updateStatus.state === 'downloading' && (
                    <div className="h-1 w-full bg-black/10 dark:bg-white/10 rounded-full overflow-hidden">
                      <div
                        className="h-full bg-[var(--accent)] transition-all duration-200"
                        style={{ width: `${Math.max(8, updateStatus.progress)}%` }}
                      />
                    </div>
                  )}
                  {updateStatus.notes &&
                    (updateStatus.state === 'ready' || updateStatus.state === 'available') && (
                      <p className="text-xs text-[#66645E] dark:text-[#9C9A92]">
                        Nouveauté : {updateStatus.notes}
                      </p>
                    )}
                </div>
              )}

              {!nativeMode && (
                <p className="text-xs text-[#66645E] dark:text-[#9C9A92]">
                  Chaque push sur GitHub publie automatiquement{' '}
                  <code className="font-mono-tabular">eveil-latest.apk</code> dans la release{' '}
                  <code className="font-mono-tabular">latest</code> avec la même signature pour des mises à jour directes sans désinstaller.
                </p>
              )}
            </div>
          </div>
        </Section>

        {/* SECTION 4: Android Permissions & Smartwatch Relay */}
        <Section id="autorisations" icon={<Smartphone className="w-4 h-4" />} title="Autorisations Android & Montre connectée" isOpen={isOpen('autorisations')} onToggle={toggle}>

          <div className="divide-y divide-black/10 dark:divide-white/10 border-y border-black/10 dark:border-white/10">
            {permissionRows.map((row) => (
              <div key={row.key} className="py-4 flex items-center justify-between gap-4">
                <div className="min-w-0">
                  <div className="text-sm font-medium">{row.title}</div>
                  <div className="text-xs text-[#66645E] dark:text-[#9C9A92] mt-0.5">
                    {row.detail}
                  </div>
                </div>
                {nativeMode ? (
                  row.granted ? (
                    <span className="inline-flex items-center gap-1 text-xs font-medium text-[#181816] dark:text-[#F4F3EF] shrink-0">
                      <Check className="w-3.5 h-3.5 text-[var(--accent)]" />
                      Autorisé
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={row.action}
                      className="min-h-[38px] px-3.5 rounded-md bg-[var(--accent)] hover:opacity-90 text-[#FAF9F6] text-xs font-medium whitespace-nowrap shrink-0 transition-opacity"
                    >
                      Autoriser
                    </button>
                  )
                ) : (
                  <span className="text-xs text-[#66645E] dark:text-[#9C9A92] whitespace-nowrap shrink-0">
                    Sur APK Android
                  </span>
                )}
              </div>
            ))}

            <div className="py-5 space-y-2.5">
              <div className="flex items-center justify-between gap-3">
                <div className="inline-flex items-center gap-2 text-sm font-medium">
                  <Watch className="w-4 h-4 text-[var(--accent)]" />
                  Montre connectée (Amazfit, Garmin, Samsung, Wear OS…)
                </div>
                {nativeMode && (
                  <button
                    type="button"
                    onClick={() => {
                      testNativeWatchVibration();
                      setWatchTestSent(true);
                      window.setTimeout(() => setWatchTestSent(false), 3500);
                    }}
                    className="min-h-[36px] px-3 rounded-md border border-black/15 dark:border-white/15 hover:border-[var(--accent)] text-xs font-medium whitespace-nowrap shrink-0 transition-colors"
                  >
                    {watchTestSent ? 'Impulsion envoyée' : 'Tester la montre'}
                  </button>
                )}
              </div>
              <p className="text-xs text-[#66645E] dark:text-[#9C9A92] leading-relaxed">
                À chaque alarme et vérification de réveil, Éveil envoie une impulsion dédiée toutes les 12 secondes jusqu’à l’arrêt du défi. Sur <strong>Amazfit (Zepp)</strong>, Garmin Connect, Galaxy Wearable ou Mi Fitness, activez <strong>Éveil</strong> dans <em>Alertes d’applications</em>.
              </p>
            </div>
          </div>
        </Section>
      </div>
    </div>
  );
};
