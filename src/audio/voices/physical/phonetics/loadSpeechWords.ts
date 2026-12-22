import type { NpcSpeechLanguage } from '../../../../config/userSettings';
import { installEnglishWords } from './EnglishWords';
import { installRussianStress } from './RussianStress';
import { installUkrainianStress } from './UkrainianStress';

const sources: Record<NpcSpeechLanguage, [url: URL, install: (raw: Uint8Array) => void]> = {
  uk: [new URL('./ukrainian-stress.bin', import.meta.url), installUkrainianStress],
  en: [new URL('./english-words.bin', import.meta.url), installEnglishWords],
  ru: [new URL('./russian-stress.bin', import.meta.url), installRussianStress],
};
const loading: Partial<Record<NpcSpeechLanguage, Promise<void>>> = {};

/** Speech never waits long for the dictionary: the built-in words and rules cover the gap. */
export function loadSpeechWords(lang: NpcSpeechLanguage): Promise<void> {
  const [url, install] = sources[lang];
  loading[lang] ??= fetch(url)
    .then(async (response) => {
      if (!response.ok || !response.body) throw new Error(`Dictionary: ${response.status}`);
      const plain = response.body.pipeThrough(new DecompressionStream('gzip'));
      install(new Uint8Array(await new Response(plain).arrayBuffer()));
    })
    .catch(() => { delete loading[lang]; });
  return Promise.race([loading[lang]!, new Promise<void>(resolve => setTimeout(resolve, 300))]);
}
