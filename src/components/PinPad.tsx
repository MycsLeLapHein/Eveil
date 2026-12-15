import React, { useState } from 'react';
import { Delete } from 'lucide-react';

export const PIN_MIN_LENGTH = 2;
export const PIN_MAX_LENGTH = 6;

export function isValidPin(pin: string): boolean {
  return new RegExp(`^\\d{${PIN_MIN_LENGTH},${PIN_MAX_LENGTH}}$`).test(pin);
}

interface PinPadProps {
  /** Text above the dots. */
  title: string;
  submitLabel: string;
  /** Returns an error message to show, or null when the code is accepted. */
  onSubmit: (pin: string) => string | null;
}

/** Numeric keypad to type a 2 to 6 digit code. */
export const PinPad: React.FC<PinPadProps> = ({ title, submitLabel, onSubmit }) => {
  const [input, setInput] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  const press = (key: string) => {
    setErrorMsg('');
    if (key === 'del') {
      setInput((prev) => prev.slice(0, -1));
      return;
    }
    setInput((prev) => (prev.length < PIN_MAX_LENGTH ? prev + key : prev));
  };

  const submit = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!isValidPin(input)) {
      setErrorMsg(`Le code doit faire de ${PIN_MIN_LENGTH} à ${PIN_MAX_LENGTH} chiffres.`);
      return;
    }
    const error = onSubmit(input);
    if (error) {
      setErrorMsg(error);
      setInput('');
    }
  };

  const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '', '0', 'del'];

  return (
    <form onSubmit={submit} className="space-y-5">
      <div className="text-sm text-center text-[#66645E] dark:text-[#9C9A92]">{title}</div>
      <div className="flex justify-center gap-3" aria-live="polite" aria-label={`${input.length} chiffres saisis`}>
        {Array.from({ length: PIN_MAX_LENGTH }).map((_, i) => (
          <span
            key={i}
            className={`w-3.5 h-3.5 rounded-full border ${
              i < input.length
                ? 'bg-[var(--accent)] border-[var(--accent)]'
                : 'border-black/25 dark:border-white/25'
            }`}
          />
        ))}
      </div>
      <input
        type="password"
        inputMode="numeric"
        autoComplete="off"
        value={input}
        onChange={(e) => {
          setErrorMsg('');
          setInput(e.target.value.replace(/\D/g, '').slice(0, PIN_MAX_LENGTH));
        }}
        aria-label="Code PIN"
        className="sr-only"
      />
      {errorMsg && <p className="text-sm text-center text-red-600 dark:text-red-400">{errorMsg}</p>}
      <div className="grid grid-cols-3 gap-2">
        {keys.map((k, i) =>
          k === '' ? (
            <span key={i} />
          ) : (
            <button
              key={i}
              type="button"
              onClick={() => press(k)}
              aria-label={k === 'del' ? 'Effacer' : k}
              className="min-h-[52px] rounded-lg border border-black/12 dark:border-white/12 font-mono-tabular text-xl font-medium flex items-center justify-center active:bg-black/5 dark:active:bg-white/5"
            >
              {k === 'del' ? <Delete className="w-5 h-5" /> : k}
            </button>
          )
        )}
      </div>
      <button
        type="submit"
        className="w-full min-h-[48px] rounded-lg bg-[var(--accent)] hover:opacity-90 text-[#FAF9F6] font-medium text-sm transition-opacity"
      >
        {submitLabel}
      </button>
    </form>
  );
};

interface PinSetupProps {
  onDone: (pin: string) => void;
  submitLabel?: string;
}

/** Choose a new code, typed twice. */
export const PinSetup: React.FC<PinSetupProps> = ({ onDone, submitLabel = 'Enregistrer le code' }) => {
  const [first, setFirst] = useState<string | null>(null);
  if (first === null) {
    return (
      <PinPad
        key="first"
        title={`Choisissez un code de ${PIN_MIN_LENGTH} à ${PIN_MAX_LENGTH} chiffres`}
        submitLabel="Continuer"
        onSubmit={(pin) => {
          setFirst(pin);
          return null;
        }}
      />
    );
  }
  return (
    <div className="space-y-3">
      <PinPad
        key="confirm"
        title="Retapez le code pour confirmer"
        submitLabel={submitLabel}
        onSubmit={(pin) => {
          if (pin !== first) return 'Les deux codes ne correspondent pas.';
          onDone(pin);
          return null;
        }}
      />
      <button
        type="button"
        onClick={() => setFirst(null)}
        className="w-full text-xs underline text-[#66645E] dark:text-[#9C9A92]"
      >
        Choisir un autre code
      </button>
    </div>
  );
};
