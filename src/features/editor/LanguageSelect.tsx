import { useEditorStore } from '../../stores/useEditorStore';
import { ENABLED_LANGUAGES, LANGUAGE_LABELS } from '../../lib/languages';
import type { Language } from '../../types/problem';

/**
 * The language dropdown. What a switch does to the open attempt is the page's business
 * (its code, recording and results all change with it), so this only reports the choice.
 */
export function LanguageSelect({ onChange }: { onChange: (next: Language) => void }) {
  const language = useEditorStore((s) => s.language);

  return (
    <select
      value={language}
      onChange={(e) => onChange(e.target.value as Language)}
      className="rounded border border-zinc-700 bg-zinc-800 px-2 py-1 text-sm text-zinc-100"
      aria-label="Language"
    >
      {ENABLED_LANGUAGES.map((l) => (
        <option key={l} value={l}>
          {LANGUAGE_LABELS[l]}
        </option>
      ))}
    </select>
  );
}
