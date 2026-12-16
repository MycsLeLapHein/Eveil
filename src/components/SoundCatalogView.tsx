import React, { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, Play, Square } from 'lucide-react';
import { AmbientSoundId, RingtoneId } from '../types/alarm';
import { AMBIENT_SOUNDS, RINGTONES } from '../data/defaults';
import { soundEngine, CONCRETE_RINGTONE_IDS } from '../audio/soundEngine';

interface SoundCatalogViewProps {
  randomExcluded: string[];
  onSetRandomExcluded: (ids: string[]) => void;
  defaultRingtone: RingtoneId;
  onSetDefaultRingtone: (id: RingtoneId) => void;
}

export const SoundCatalogView: React.FC<SoundCatalogViewProps> = ({
  randomExcluded,
  onSetRandomExcluded,
  defaultRingtone,
  onSetDefaultRingtone,
}) => {
  const [playingRingtone, setPlayingRingtone] = useState<RingtoneId | null>(null);
  const [playingAmbient, setPlayingAmbient] = useState<AmbientSoundId | null>(null);
  const [volume, setVolume] = useState(0.75);
  const [poolOpen, setPoolOpen] = useState(false);
  const includedCount = CONCRETE_RINGTONE_IDS.length - randomExcluded.length;

  const toggleInPool = (id: string) => {
    if (randomExcluded.includes(id)) {
      onSetRandomExcluded(randomExcluded.filter((x) => x !== id));
    } else if (includedCount > 1) {
      onSetRandomExcluded([...randomExcluded, id]);
    }
  };
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    return () => {
      soundEngine.stopRingtone();
      soundEngine.stopAmbient();
    };
  }, []);

  // Real-time Web Audio AnalyserNode waveform renderer
  useEffect(() => {
    let rafId = 0;
    const draw = () => {
      const canvas = canvasRef.current;
      if (canvas) {
        const ctx = canvas.getContext('2d');
        const analyser = soundEngine.getAnalyser();
        if (ctx) {
          const w = canvas.width;
          const h = canvas.height;
          ctx.clearRect(0, 0, w, h);

          ctx.lineWidth = 2;
          const accentColor =
            getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() ||
            '#C83A1E';
          ctx.strokeStyle =
            playingRingtone || playingAmbient ? accentColor : 'rgba(130, 128, 120, 0.35)';
          ctx.beginPath();

          if (analyser && (playingRingtone || playingAmbient)) {
            const bufferLength = analyser.frequencyBinCount;
            const dataArray = new Uint8Array(bufferLength);
            analyser.getByteTimeDomainData(dataArray);
            const sliceWidth = w / bufferLength;
            let x = 0;
            for (let i = 0; i < bufferLength; i++) {
              const v = dataArray[i] / 128.0;
              const y = (v * h) / 2;
              if (i === 0) ctx.moveTo(x, y);
              else ctx.lineTo(x, y);
              x += sliceWidth;
            }
          } else {
            ctx.moveTo(0, h / 2);
            ctx.lineTo(w, h / 2);
          }
          ctx.stroke();
        }
      }
      rafId = requestAnimationFrame(draw);
    };
    draw();
    return () => cancelAnimationFrame(rafId);
  }, [playingRingtone, playingAmbient]);

  const toggleRingtone = (id: RingtoneId) => {
    soundEngine.stopAmbient();
    setPlayingAmbient(null);
    if (playingRingtone === id) {
      soundEngine.stopRingtone();
      setPlayingRingtone(null);
    } else {
      soundEngine.startRingtone(id, { volume, crescendo: false });
      setPlayingRingtone(id);
    }
  };

  const toggleAmbient = (id: AmbientSoundId) => {
    soundEngine.stopRingtone();
    setPlayingRingtone(null);
    if (playingAmbient === id) {
      soundEngine.stopAmbient();
      setPlayingAmbient(null);
    } else {
      soundEngine.startAmbient(id, volume * 0.65);
      setPlayingAmbient(id);
    }
  };

  const handleVolumeChange = (v: number) => {
    setVolume(v);
    if (playingAmbient) {
      soundEngine.setAmbientVolume(v * 0.65);
    } else if (playingRingtone) {
      soundEngine.startRingtone(playingRingtone, { volume: v, crescendo: false, reuseRandomPick: true });
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-start">
      {/* Left 4 cols: Live Acoustic Monitor & Volume Control */}
      <aside className="lg:col-span-4 space-y-6 lg:sticky lg:top-24">
        <div className="border-b border-black/10 dark:border-white/10 pb-4">
          <h2 className="font-display text-2xl sm:text-3xl font-semibold text-balance">
            Catalogue sonore
          </h2>
          <p className="mt-1.5 text-sm text-[#66645E] dark:text-[#9C9A92]">
            Toutes les sonneries sont synthétisées localement sans dépendance réseau, garantissant un réveil fiable même hors ligne.
          </p>
        </div>

        <div className="space-y-2">
          <div className="flex items-center justify-between text-xs text-[#66645E] dark:text-[#9C9A92]">
            <span>Signal audio en direct</span>
            <span
              className={`font-mono-tabular ${
                playingRingtone || playingAmbient ? 'text-[var(--accent)] font-medium' : ''
              }`}
            >
              {playingRingtone
                ? RINGTONES.find((r) => r.id === playingRingtone)?.name
                : playingAmbient
                ? AMBIENT_SOUNDS.find((a) => a.id === playingAmbient)?.name
                : 'En veille'}
            </span>
          </div>
          <div className="rounded-lg bg-[var(--bg-subtle)] border border-[var(--accent-border)] p-3">
            <canvas ref={canvasRef} width={360} height={84} className="w-full h-[84px] block" />
          </div>
        </div>

        <div className="space-y-2.5 pt-2">
          <div className="flex items-center justify-between text-xs">
            <span className="text-[#66645E] dark:text-[#9C9A92]">Volume d’écoute</span>
            <span className="font-mono-tabular font-medium">{Math.round(volume * 100)} %</span>
          </div>
          <input
            type="range"
            min={0.2}
            max={1}
            step={0.05}
            value={volume}
            onChange={(e) => handleVolumeChange(Number(e.target.value))}
            className="w-full eveil-slider"
          />
        </div>
      </aside>

      {/* Right 8 cols: Ruled Lists of Alarm Ringtones & Ambient Sleep Sounds */}
      <div className="lg:col-span-8 space-y-10">
        <section className="space-y-3">
          <div className="flex items-baseline justify-between">
            <h3 className="font-display text-xl font-semibold">Sonneries de réveil</h3>
            <span className="text-xs text-[#66645E] dark:text-[#9C9A92]">
              {RINGTONES.length} profils acoustiques
            </span>
          </div>

          <div className="divide-y divide-black/10 dark:divide-white/10 border-y border-black/10 dark:border-white/10">
            {RINGTONES.map((r) => {
              const isPlaying = playingRingtone === r.id;
              const isDefault = defaultRingtone === r.id;
              return (
                <React.Fragment key={r.id}>
                <div
                  className={`py-4 flex flex-wrap sm:flex-nowrap items-center justify-between gap-4 transition-colors ${
                    isPlaying ? 'bg-[var(--accent-soft)] -mx-3 px-3 rounded-lg' : ''
                  }`}
                >
                  <div className="flex items-center gap-4 min-w-0">
                    <button
                      type="button"
                      onClick={() => toggleRingtone(r.id)}
                      aria-label={isPlaying ? `Arrêter ${r.name}` : `Écouter ${r.name}`}
                      className={`min-w-[44px] min-h-[44px] rounded-full flex items-center justify-center border transition-colors shrink-0 ${
                        isPlaying
                          ? 'bg-[var(--accent)] border-[var(--accent)] text-[#FAF9F6]'
                          : 'border-black/15 dark:border-white/15 hover:border-[var(--accent)]'
                      }`}
                    >
                      {isPlaying ? <Square className="w-3.5 h-3.5" /> : <Play className="w-4 h-4 ml-0.5" />}
                    </button>
                    <div className="min-w-0">
                      <div className="text-base font-medium">{r.name}</div>
                      <div className="text-xs text-[#66645E] dark:text-[#9C9A92] mt-0.5">
                        {r.intensity} · {r.tempoLabel} · {r.character}
                      </div>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => onSetDefaultRingtone(r.id)}
                    className={`min-h-[40px] px-3.5 rounded-md text-xs font-medium whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 transition-colors ${
                      isDefault
                        ? 'text-[var(--accent)]'
                        : 'border border-black/12 dark:border-white/12 text-[#66645E] dark:text-[#9C9A92] hover:text-[#181816] dark:hover:text-[#F4F3EF]'
                    }`}
                  >
                    {isDefault && <Check className="w-3.5 h-3.5" />}
                    {isDefault ? 'Par défaut' : 'Choisir par défaut'}
                  </button>
                </div>
                {r.id === 'aleatoire' && (
                  <div className="py-3">
                    <button
                      type="button"
                      onClick={() => setPoolOpen((o) => !o)}
                      aria-expanded={poolOpen}
                      className="min-h-[44px] w-full flex items-center justify-between gap-3 px-3.5 rounded-md border border-black/12 dark:border-white/12 text-sm font-medium"
                    >
                      <span>
                        Sonneries du tirage : {includedCount} sur {CONCRETE_RINGTONE_IDS.length}
                      </span>
                      <ChevronDown
                        className={`w-4 h-4 transition-transform ${poolOpen ? 'rotate-180' : ''}`}
                      />
                    </button>
                    {poolOpen && (
                      <div className="mt-2 space-y-1">
                        <div className="flex gap-2 pb-1">
                          <button
                            type="button"
                            onClick={() => onSetRandomExcluded([])}
                            className="min-h-[40px] px-3 rounded-md text-xs border border-black/12 dark:border-white/12"
                          >
                            Tout cocher
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              onSetRandomExcluded(
                                RINGTONES.filter(
                                  (x) => x.id !== 'aleatoire' && x.intensity === 'Forte'
                                ).map((x) => x.id)
                              )
                            }
                            className="min-h-[40px] px-3 rounded-md text-xs border border-black/12 dark:border-white/12"
                          >
                            Exclure les sons forts
                          </button>
                        </div>
                        {RINGTONES.filter((x) => x.id !== 'aleatoire').map((x) => {
                          const checked = !randomExcluded.includes(x.id);
                          const isLast = checked && includedCount <= 1;
                          return (
                            <label
                              key={x.id}
                              className="min-h-[44px] flex items-center gap-3 px-1 text-sm cursor-pointer"
                            >
                              <input
                                type="checkbox"
                                checked={checked}
                                disabled={isLast}
                                onChange={() => toggleInPool(x.id)}
                                className="w-5 h-5 accent-[var(--accent)]"
                              />
                              <span className="flex-1">{x.name}</span>
                              <span className="text-xs text-[#66645E] dark:text-[#9C9A92]">
                                {x.intensity}
                              </span>
                            </label>
                          );
                        })}
                        <p className="text-xs text-[#66645E] dark:text-[#9C9A92] pt-1">
                          Au moins une sonnerie doit rester cochée.
                        </p>
                      </div>
                    )}
                  </div>
                )}
                </React.Fragment>
              );
            })}
          </div>
        </section>

        <section className="space-y-3">
          <div className="flex items-baseline justify-between">
            <h3 className="font-display text-xl font-semibold">Ambiances d’endormissement</h3>
            <span className="text-xs text-[#66645E] dark:text-[#9C9A92]">
              Utilisables dans le mode suivi
            </span>
          </div>

          <div className="divide-y divide-black/10 dark:divide-white/10 border-y border-black/10 dark:border-white/10">
            {AMBIENT_SOUNDS.map((a) => {
              const isPlaying = playingAmbient === a.id;
              return (
                <div
                  key={a.id}
                  className={`py-4 flex items-center justify-between gap-4 transition-colors ${
                    isPlaying ? 'bg-[var(--accent-soft)] -mx-3 px-3 rounded-lg' : ''
                  }`}
                >
                  <div className="flex items-center gap-4 min-w-0">
                    <button
                      type="button"
                      onClick={() => toggleAmbient(a.id)}
                      aria-label={isPlaying ? `Arrêter ${a.name}` : `Écouter ${a.name}`}
                      className={`min-w-[44px] min-h-[44px] rounded-full flex items-center justify-center border transition-colors shrink-0 ${
                        isPlaying
                          ? 'bg-[var(--accent)] border-[var(--accent)] text-[#FAF9F6]'
                          : 'border-black/15 dark:border-white/15 hover:border-[var(--accent)]'
                      }`}
                    >
                      {isPlaying ? <Square className="w-3.5 h-3.5" /> : <Play className="w-4 h-4 ml-0.5" />}
                    </button>
                    <div>
                      <div className="text-base font-medium">{a.name}</div>
                      <div className="text-xs text-[#66645E] dark:text-[#9C9A92] mt-0.5">
                        {a.description}
                      </div>
                    </div>
                  </div>
                  <span className="text-xs text-[#66645E] dark:text-[#9C9A92] shrink-0">
                    {isPlaying ? 'En lecture' : 'Continu'}
                  </span>
                </div>
              );
            })}
          </div>
        </section>
      </div>
    </div>
  );
};
