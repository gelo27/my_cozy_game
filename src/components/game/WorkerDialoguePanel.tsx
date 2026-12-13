import { useState } from 'react';
import { VolumeX, X } from 'lucide-react';
import type { GameplayManager } from '../../gameplay/GameplayManager';
import { worldSettings } from '../../world/WorldSettings';
import { useLang } from '../../i18n/i18n';
import { type Intent } from '../../npc/dialogue/DialogueEngine';
import { dialogueChoiceText, dialogueText } from '../../npc/dialogue/DialogueText';

export function WorkerDialoguePanel({ gameplay }: { gameplay: GameplayManager }) {
  const lang = useLang();
  const [view, setView] = useState(() => gameplay.dialogue.playerView);
  const worker = gameplay.menuWorker;
  if (!view || !worker) return null;
  const { act, choices } = view;
  const close = () => gameplay.openPanel(null);
  const choose = (intent: Intent) => {
    gameplay.answerWorkerDialogue(act.id, intent);
    setView(gameplay.dialogue.playerView);
  };
  const stopLabel = lang === 'uk' ? 'Пропустити озвучення' : 'Skip voice';
  const closeLabel = lang === 'uk' ? 'Закрити розмову' : 'Close conversation';
  return (
    <div className="absolute inset-0 z-[44] flex items-end justify-center bg-black/25 p-3 pb-6 pointer-events-auto sm:items-center"
      onClick={(event) => { if (event.target === event.currentTarget) close(); }}>
      <section role="dialog" aria-modal="true" aria-labelledby="worker-dialogue-title"
        className="max-h-[85dvh] w-full max-w-md overflow-y-auto rounded-2xl border-2 border-[#e9dcc3] bg-[#fffaf0] p-4 text-[#4a3b2a] shadow-xl">
        <div className="flex items-center justify-between gap-2">
          <h2 id="worker-dialogue-title" className="font-extrabold">{worker.name}</h2>
          <div className="flex gap-1">
            <button type="button" aria-label={stopLabel} title={stopLabel} onClick={() => gameplay.npcVoice.stopDialogue()}
              className="grid min-h-11 min-w-11 place-items-center rounded-lg hover:bg-[#e8d4ad]"><VolumeX size={19} /></button>
            <button type="button" aria-label={closeLabel} title={closeLabel} onClick={close}
              className="grid min-h-11 min-w-11 place-items-center rounded-lg hover:bg-[#e8d4ad]"><X size={19} /></button>
          </div>
        </div>
        <p aria-live="polite" className="mb-4 min-h-12 text-base leading-relaxed">
          {dialogueText(act, lang, gameplay.dialogueActorName, worldSettings.day)}
        </p>
        <div className="grid gap-2">
          {choices.map((intent) => <button key={intent} type="button" onClick={() => choose(intent)}
            className="min-h-11 rounded-xl border border-[#e9dcc3] px-3 text-left text-sm font-bold hover:bg-[#e8d4ad]">
            {dialogueChoiceText(intent, lang)}
          </button>)}
        </div>
      </section>
    </div>
  );
}
