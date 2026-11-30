import { useSyncExternalStore } from 'react';
import type { NpcVoice } from '../../audio/NpcVoice';

export function NpcSubtitle({ voice }: { voice: NpcVoice }) {
  const line = useSyncExternalStore(voice.subscribe, voice.getSubtitle);
  return (
    <div aria-live="polite" className="pointer-events-none absolute inset-x-4 bottom-28 z-[44] flex justify-center sm:bottom-24">
      {line && (
        <p className="max-w-md rounded-xl bg-stone-950/80 px-4 py-2 text-center text-sm text-white shadow-lg">
          <span className="mr-2 font-semibold text-amber-200">{line.name}</span>{line.text}
        </p>
      )}
    </div>
  );
}
