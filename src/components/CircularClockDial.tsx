import React from 'react';
import { ActiveSnooze, Alarm } from '../types/alarm';
import { formatCountdownFrench } from '../data/defaults';

interface CircularClockDialProps {
  now: Date;
  nextAlarmInfo: { alarm: Alarm; date: Date } | null;
  activeSnooze: ActiveSnooze | null;
  onCancelSnooze: () => void;
}

const SIZE = 284;
const CENTER = SIZE / 2;
const RADIUS = 122;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;

export const CircularClockDial: React.FC<CircularClockDialProps> = ({
  now,
  nextAlarmInfo,
  activeSnooze,
  onCancelSnooze,
}) => {
  const clockHM = now.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
  const clockSec = now.getSeconds().toString().padStart(2, '0');
  const dateFrench = now.toLocaleDateString('fr-FR', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  });

  // Compute dial arc progress:
  // - Active snooze: progress of snooze countdown
  // - Active next alarm: share of a 12h/24h window remaining
  // - No alarm: smooth seconds sweep around the dial
  let progress = now.getSeconds() / 60;
  if (activeSnooze) {
    const remainingMs = Math.max(0, activeSnooze.resumeAt - now.getTime());
    progress = Math.min(1, Math.max(0.06, 1 - remainingMs / (10 * 60_000)));
  } else if (nextAlarmInfo) {
    const diffMs = Math.max(0, nextAlarmInfo.date.getTime() - now.getTime());
    const horizonMs = 12 * 60 * 60_000;
    const clamped = Math.min(horizonMs, diffMs);
    progress = Math.min(1, Math.max(0.05, 1 - clamped / horizonMs));
  }

  const dashOffset = CIRCUMFERENCE * (1 - progress);
  const angleRad = (progress * 360 - 90) * (Math.PI / 180);
  const tipX = CENTER + RADIUS * Math.cos(angleRad);
  const tipY = CENTER + RADIUS * Math.sin(angleRad);

  return (
    <div className="flex flex-col items-center">
      <div className="relative w-[264px] h-[264px] sm:w-[284px] sm:h-[284px] flex items-center justify-center">
        <svg
          viewBox={`0 0 ${SIZE} ${SIZE}`}
          className="absolute inset-0 w-full h-full"
          aria-hidden="true"
        >
          {/* Subtle harmonized dial face */}
          <circle
            cx={CENTER}
            cy={CENTER}
            r={RADIUS - 6}
            fill="var(--accent-soft)"
            fillOpacity="0.55"
          />

          {/* Subtle 60 horological dial ticks (12 major hours tinted in accent) */}
          {Array.from({ length: 60 }, (_, idx) => {
            const isMajor = idx % 5 === 0;
            const deg = idx * 6 - 90;
            const rad = (deg * Math.PI) / 180;
            const outerR = RADIUS + 12;
            const innerR = RADIUS + (isMajor ? 5 : 8.5);
            const x1 = CENTER + innerR * Math.cos(rad);
            const y1 = CENTER + innerR * Math.sin(rad);
            const x2 = CENTER + outerR * Math.cos(rad);
            const y2 = CENTER + outerR * Math.sin(rad);
            return (
              <line
                key={idx}
                x1={x1}
                y1={y1}
                x2={x2}
                y2={y2}
                stroke={isMajor ? 'var(--accent)' : 'currentColor'}
                strokeOpacity={isMajor ? 0.55 : 0.13}
                strokeWidth={isMajor ? 1.6 : 1}
                strokeLinecap="round"
              />
            );
          })}

          {/* Hairline base circle */}
          <circle
            cx={CENTER}
            cy={CENTER}
            r={RADIUS}
            fill="none"
            stroke="var(--accent)"
            strokeOpacity="0.16"
            strokeWidth="2"
          />

          {/* Accent countdown / live sweep arc */}
          <circle
            cx={CENTER}
            cy={CENTER}
            r={RADIUS}
            fill="none"
            stroke="var(--accent)"
            strokeWidth="3.2"
            strokeLinecap="round"
            strokeDasharray={CIRCUMFERENCE}
            strokeDashoffset={dashOffset}
            transform={`rotate(-90 ${CENTER} ${CENTER})`}
            className="transition-[stroke-dashoffset] duration-300"
          />

          {/* Crisp horological tip dot */}
          <circle cx={tipX} cy={tipY} r="4.5" fill="var(--accent)" />
        </svg>

        {/* Centered Horological Typography */}
        <div className="relative z-10 text-center px-6 space-y-1.5 select-none">
          <div className="text-[11px] font-medium tracking-wide uppercase text-[var(--accent)] truncate max-w-[185px] mx-auto">
            {activeSnooze
              ? `Rappel · ${activeSnooze.alarmLabel}`
              : nextAlarmInfo
                ? `Prochain · ${nextAlarmInfo.alarm.time}`
                : 'Aucune alarme'}
          </div>

          <div className="flex items-baseline justify-center gap-1">
            <span className="font-mono-tabular text-5xl sm:text-[3.35rem] font-semibold tracking-tight leading-none">
              {clockHM}
            </span>
            <span className="font-mono-tabular text-lg sm:text-xl font-medium text-[var(--accent)] opacity-85">
              :{clockSec}
            </span>
          </div>

          <p className="text-xs capitalize text-[#66645E] dark:text-[#9C9A92]">
            {dateFrench}
          </p>

          {activeSnooze ? (
            <div className="pt-1 space-y-0.5">
              <div className="text-[11px] font-mono-tabular font-medium text-[#181816] dark:text-[#F4F3EF]">
                Reprise {formatCountdownFrench(new Date(activeSnooze.resumeAt), now)}
              </div>
              <button
                type="button"
                onClick={onCancelSnooze}
                className="text-[11px] underline underline-offset-4 text-[#66645E] dark:text-[#9C9A92] hover:text-[#181816] dark:hover:text-[#F4F3EF]"
              >
                Annuler le rappel
              </button>
            </div>
          ) : nextAlarmInfo ? (
            <div className="pt-0.5 text-[11px] font-mono-tabular text-[#66645E] dark:text-[#9C9A92]">
              Sonne {formatCountdownFrench(nextAlarmInfo.date, now)}
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
};
