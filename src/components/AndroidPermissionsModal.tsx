import React, { useEffect, useState } from 'react';
import { Check, Shield, Smartphone, Watch, X } from 'lucide-react';
import {
  AndroidPermissionStatus,
  AntiCheatConfig,
  getAndroidPermissions,
  isAndroidApk,
  removeAndroidDeviceAdmin,
  requestAndroidDeviceAdmin,
  requestBatteryExemption,
  requestExactAlarmPermission,
  requestNotificationPermission,
  requestOverlayPermission,
  testNativeWatchVibration,
} from '../native/androidBridge';

interface AndroidPermissionsModalProps {
  antiCheat: AntiCheatConfig;
  onChangeAntiCheat: (next: AntiCheatConfig) => void;
  onClose: () => void;
}

export const AndroidPermissionsModal: React.FC<AndroidPermissionsModalProps> = ({
  antiCheat,
  onChangeAntiCheat,
  onClose,
}) => {
  const nativeMode = isAndroidApk();
  const [perms, setPerms] = useState<AndroidPermissionStatus | null>(() => getAndroidPermissions());
  const [watchTestSent, setWatchTestSent] = useState(false);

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

  const rows = [
    {
      key: 'overlay',
      title: 'Afficher au-dessus des autres applications',
      detail: 'SYSTEM_ALERT_WINDOW · Ouvre le défi de réveil par-dessus toutes les apps et ramène Éveil au premier plan.',
      granted: perms?.overlay ?? false,
      action: requestOverlayPermission,
    },
    {
      key: 'exactAlarm',
      title: 'Alarmes et rappels exacts',
      detail: 'SCHEDULE_EXACT_ALARM · Garantit le déclenchement à la seconde près via AlarmManager.',
      granted: perms?.exactAlarm ?? false,
      action: requestExactAlarmPermission,
    },
    {
      key: 'battery',
      title: 'Rester actif sans restriction batterie',
      detail: 'IGNORE_BATTERY_OPTIMIZATIONS · Empêche Android de fermer Éveil pendant la nuit.',
      granted: perms?.battery ?? false,
      action: requestBatteryExemption,
    },
    {
      key: 'notifications',
      title: 'Notifications plein écran & montre',
      detail: 'POST_NOTIFICATIONS · Maintient le service d’alarme prioritaire et les vibrations montre.',
      granted: perms?.notifications ?? false,
      action: requestNotificationPermission,
    },
  ];

  const deviceAdminActive = Boolean(perms?.deviceAdmin);

  return (
    <div
      className="fixed inset-0 z-50 bg-black/50 backdrop-blur-[2px] flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-xl max-h-[90vh] overflow-y-auto rounded-xl bg-[#FAF9F6] dark:bg-[#141413] text-[#181816] dark:text-[#F4F3EF] border border-black/12 dark:border-white/12 p-6 sm:p-7 space-y-6"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label="Sécurité anti-triche et configuration Android"
      >
        <div className="flex items-start justify-between gap-4 border-b border-black/10 dark:border-white/10 pb-4">
          <div>
            <div className="inline-flex items-center gap-2 text-xs font-medium text-[#C83A1E] dark:text-[#E25134]">
              <Smartphone className="w-3.5 h-3.5" />
              {nativeMode ? 'Application Android (.apk) active' : 'Sécurité anti-triche & Android (.apk)'}
            </div>
            <h2 className="font-display text-2xl font-semibold mt-1">
              Anti-triche et autorisations
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer"
            className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-md hover:bg-black/5 dark:hover:bg-white/8"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Anti-Cheat Protections Section */}
        <section className="space-y-1 pb-4 border-b border-black/10 dark:border-white/10">
          <div className="inline-flex items-center gap-2 text-xs font-medium text-[#66645E] dark:text-[#9C9A92] pb-2">
            <Shield className="w-3.5 h-3.5 text-[#C83A1E] dark:text-[#E25134]" />
            Protection pendant la sonnerie
          </div>

          <div className="divide-y divide-black/10 dark:divide-white/10 border-t border-black/10 dark:border-white/10">
            <label className="py-3.5 flex items-center justify-between gap-4 cursor-pointer">
              <div>
                <div className="text-sm font-medium">Empêcher de baisser le son</div>
                <div className="text-xs text-[#66645E] dark:text-[#9C9A92] mt-0.5">
                  Bloque les boutons Volume − et Muet du smartphone et verrouille le niveau Alarme tant que le défi n’est pas résolu.
                </div>
              </div>
              <input
                type="checkbox"
                checked={antiCheat.preventVolumeDown}
                onChange={(e) =>
                  onChangeAntiCheat({ ...antiCheat, preventVolumeDown: e.target.checked })
                }
                className="w-5 h-5 accent-[#C83A1E] shrink-0 cursor-pointer"
              />
            </label>

            <label className="py-3.5 flex items-center justify-between gap-4 cursor-pointer">
              <div>
                <div className="text-sm font-medium">Empêcher de quitter l’application</div>
                <div className="text-xs text-[#66645E] dark:text-[#9C9A92] mt-0.5">
                  Bloque le bouton Retour et ramène automatiquement Éveil au premier plan si vous tentez de revenir à l’accueil ou de fermer l’app.
                </div>
              </div>
              <input
                type="checkbox"
                checked={antiCheat.preventAppExit}
                onChange={(e) =>
                  onChangeAntiCheat({ ...antiCheat, preventAppExit: e.target.checked })
                }
                className="w-5 h-5 accent-[#C83A1E] shrink-0 cursor-pointer"
              />
            </label>

            <div className="py-3.5 flex items-center justify-between gap-4">
              <div className="min-w-0">
                <div className="text-sm font-medium">Empêcher de désinstaller ou désactiver l’app</div>
                <div className="text-xs text-[#66645E] dark:text-[#9C9A92] mt-0.5">
                  Protection Administrateur d’appareil Android (désactivable ici quand vous êtes bien réveillé).
                </div>
              </div>
              {nativeMode ? (
                deviceAdminActive ? (
                  <button
                    type="button"
                    onClick={removeAndroidDeviceAdmin}
                    className="min-h-[38px] px-3.5 rounded-md border border-black/15 dark:border-white/15 text-xs font-medium whitespace-nowrap shrink-0 hover:border-[#C83A1E] transition-colors"
                  >
                    Désactiver
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={requestAndroidDeviceAdmin}
                    className="min-h-[38px] px-3.5 rounded-md bg-[#C83A1E] hover:bg-[#B03118] text-[#FAF9F6] text-xs font-medium whitespace-nowrap shrink-0 transition-colors"
                  >
                    Activer
                  </button>
                )
              ) : (
                <span className="text-xs text-[#66645E] dark:text-[#9C9A92] whitespace-nowrap shrink-0">
                  Disponible sur APK
                </span>
              )}
            </div>
          </div>
        </section>

        {/* Dedicated Alarm Audio Channel info */}
        <div className="pb-4 border-b border-black/10 dark:border-white/10 space-y-1.5">
          <div className="flex items-center justify-between">
            <span className="text-sm font-medium">Canal audio système Alarme (USAGE_ALARM)</span>
            <span className="font-mono-tabular text-xs font-medium text-[#C83A1E] dark:text-[#E25134]">
              {nativeMode && perms
                ? `Volume Alarme : ${perms.alarmVolumePercent} %`
                : 'Intégré dans l’APK'}
            </span>
          </div>
          <p className="text-xs text-[#66645E] dark:text-[#9C9A92]">
            Dans l’APK Android, les 7 sonneries sont synthétisées sur le flux natif STREAM_ALARM : elles sonnent au volume Alarme même si le volume Média est coupé ou le téléphone en silencieux.
          </p>
        </div>

        {/* Permissions Checklist */}
        <div className="divide-y divide-black/10 dark:divide-white/10 border-b border-black/10 dark:border-white/10">
          {rows.map((row) => (
            <div key={row.key} className="py-3.5 flex items-center justify-between gap-4">
              <div className="min-w-0">
                <div className="text-sm font-medium">{row.title}</div>
                <div className="text-xs text-[#66645E] dark:text-[#9C9A92] mt-0.5">{row.detail}</div>
              </div>
              {nativeMode ? (
                row.granted ? (
                  <span className="inline-flex items-center gap-1 text-xs font-medium text-[#181816] dark:text-[#F4F3EF] shrink-0">
                    <Check className="w-3.5 h-3.5 text-[#C83A1E]" />
                    Autorisé
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={row.action}
                    className="min-h-[38px] px-3.5 rounded-md bg-[#C83A1E] hover:bg-[#B03118] text-[#FAF9F6] text-xs font-medium whitespace-nowrap shrink-0 transition-colors"
                  >
                    Autoriser
                  </button>
                )
              ) : (
                <span className="text-xs text-[#66645E] dark:text-[#9C9A92] whitespace-nowrap shrink-0">
                  Demandé sur Android
                </span>
              )}
            </div>
          ))}
        </div>

        {/* Smartwatch Vibration Relay Section */}
        <div className="pb-4 border-b border-black/10 dark:border-white/10 space-y-2.5">
          <div className="flex items-center justify-between gap-3">
            <div className="inline-flex items-center gap-2 text-sm font-medium">
              <Watch className="w-4 h-4 text-[#C83A1E] dark:text-[#E25134]" />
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
                className="min-h-[36px] px-3 rounded-md border border-black/15 dark:border-white/15 hover:border-[#C83A1E] text-xs font-medium whitespace-nowrap shrink-0 transition-colors"
              >
                {watchTestSent ? 'Impulsion envoyée' : 'Tester la montre'}
              </button>
            )}
          </div>
          <p className="text-xs text-[#66645E] dark:text-[#9C9A92]">
            À chaque alarme et vérification de réveil, Éveil envoie une alerte dédiée non persistante qui fait vibrer votre poignet toutes les 12 secondes jusqu’à la résolution du défi. Sur <strong>Amazfit (Zepp)</strong>, Garmin Connect, Galaxy Wearable ou Mi Fitness, activez simplement <strong>Éveil</strong> dans <em>Alertes d’applications</em>.
          </p>
        </div>

        {!nativeMode && (
          <div className="space-y-2 text-xs text-[#66645E] dark:text-[#9C9A92]">
            <p className="font-medium text-[#181816] dark:text-[#F4F3EF]">
              Comment obtenir votre fichier .apk depuis GitHub :
            </p>
            <ol className="list-decimal pl-5 space-y-1">
              <li>Poussez ce dépôt sur GitHub (le dossier <code className="font-mono-tabular">android/</code> et le workflow Actions sont inclus).</li>
              <li>Ouvrez l’onglet <strong>Actions</strong> sur GitHub puis le workflow <strong>Build Éveil Android APK</strong>.</li>
              <li>Téléchargez l’artefact <strong>eveil-android-apk</strong> et installez <code className="font-mono-tabular">app-debug.apk</code> sur votre téléphone Android.</li>
            </ol>
          </div>
        )}

        <div className="flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[42px] px-5 rounded-md border border-black/15 dark:border-white/15 text-sm font-medium hover:bg-black/5 dark:hover:bg-white/5 transition-colors"
          >
            Fermer
          </button>
        </div>
      </div>
    </div>
  );
};
