import type { NpcSpeechLanguage } from '../../../config/userSettings';
import type { NpcSongId } from '../npcSongs';
import type { ParsedSong } from './phonetics/ukrainian';

// One syllable per existing note. Hyphens join syllables within a word,
// underscores attach a consonant-only preposition to the next syllable.
const shadeEn = ['Whose sha-dow falls, whose sha-dow falls', 'on the long road be-fore me?'];
const shadeRu = ['Чья э-то тень, чья э-то тень', 'на до-ро-гу ло-жи́-тся?'];
const pocketEn = ['Oh, my poc-ket, tell me why,', 'did you sow the seeds or I?'];
const pocketRu = ['Ах, кар-ма́н ты мой, ска-жи́,', 'кто тут се́-ял, я иль ты?'];

export const versions: Partial<Record<NpcSongId, Partial<Record<NpcSpeechLanguage, string[]>>>> = {
  uk_tin: {
    en: [
      'Fa-ther, why plant a wal-nut tree out here', 'where there is no house and no gate?',
      'Fa-ther just smiled and wiped his brow and said,', '“Come sit be-neath the pear tree, son.”',
      ...shadeEn, 'Who was it plant-ed this pear tree here?', 'No one here now can tell me.',
      'Sil-ver at my tem-ples, the wal-nut tree', 'hides half the sky a-bove my head.',
      'A new voice, the same old words I still hear.', '“Come sit be-neath the branch-es, son.”',
      ...shadeEn, 'Through all these years I feel my fa-ther', 'wrap his arms a-round me now.', 'Wrap his arms a-round me now…',
    ],
    ru: [
      'Па́-па, за-че́м ты са-жа́-ешь о-ре́х', 'там, где ни до́-ма, ни ты́-на?',
      'Ба́-тя у-лыб-ну́л-ся, вы́-тер он лоб.', '«Ся́-дем под гру́-шей, сы-но́-чек».',
      ...shadeRu, 'Кто по-са-ди́л ту гру́-шу то-гда́,', 'у-же́ ни-кто́ не вспо́м-нит.',
      'Се́-реб-ро в_во-ло-са́х. Вы́-рос о-ре́х,', 'не́-ба за-кры́л по-ло-ви́-ну.',
      'Го́-лос чу-жо́й, а сло-ва́ как то-гда́.', '«Ся́-дем в_те-ни́ мы, сы-но́-чек».',
      ...shadeRu, 'Э́-то о-те́ц че́-рез сто́ль-ко лет', 'об-ни-ма́-ет за пле́-чи.', 'Об-ни-ма́-ет за пле́-чи…',
    ],
  },
  uk_kyshenia: {
    en: [
      'I took seeds a-cross the mea-dow', 'in the dew at break of day.',
      'When I reached in-side my poc-ket,', 'all my fin-gers poked their way!',
      ...pocketEn, 'Just one row was all I planned,', 'now they sprout a-cross the land!',
      'In the sum-mer by the gar-den', 'bees were hum-ming all a-round me.',
      'Where I lost my lit-tle seed-lings,', 'sun-flow-ers ran right down to school!',
      'Friend, un-til the spring comes round,', 'keep my trou-sers safe and sound!',
      'Here I have a fist of pop-pies', 'and a poc-ket sewn up tight now!',
      ...pocketEn, 'We had planned to plant two rows,', 'now the whole path blooms and grows!',
    ],
    ru: [
      'Нёс я зёр-на че́-рез по́-ле', 'ра́-но у́-тром по ро-се́.',
      'Су́-нул ру́-ку я в_кар-ма́н свой,', 'па́ль-цы вы́-лез-ли-то все!',
      ...pocketRu, 'Я хо-те́л о-ди́н ря-до́к,', 'а за-се́-ял весь у-го́л!',
      'Ле́-том вы́-шел я из до́-ма,', 'а кру-го́м гу-дя́т уж пчё-лы!',
      'Там, где зёр-на я те-ря́л-то,', 'под-со́л-ну-хи впло́ть до шко́-лы!',
      'Кум, про-шу́ я до вес-ны́', 'сбе-ре-ги́ мо-и́ шта-ны́!',
      'У ме-ня́ есть го́р-стка ма́-ка', 'и кар-ма́н те-пе́рь без ды́-рок!',
      ...pocketRu, 'Мы хо-те́-ли два ряд-ка́,', 'за-цве-ла́ вся тро́п-ка та!',
    ],
  },
  ru_ulybka: {
    uk: [
      'Від у-смі́ш-ки сві́-тлим ста́-не день,', 'від у-смі́ш-ки про-ки-да́-є-ться ве-се́л-ка.',
      'По-да-ру́й у-смі́ш-ку дру́-гу ти,', 'і во-на́ до те́-бе зно́-ву по-вер-не́-ться.',
      'І то-ді́ на-пе́в-но враз хма́-ри пі́-дуть всі у тан, і ко́-ник нам за-гра́-є на сво-ї́й скри́п-ці.',
      'Із ма-ло́-го струм-ка́ в_нас по-чи-на́-є-ться рі-ка́, ну а дру́ж-ба по-чи-на́-є-ться з_у-смі́ш-ки.',
    ],
    en: [
      'Just a smile can light a clou-dy day,', 'just a smile can wake a rain-bow in the blue sky.',
      'Give a friend a smile a-long the way,', 'it will come right back to you a-gain by and by.',
      'Then the clouds will start to dance, all the sky will skip and prance, and a crick-et plays a tune up-on his fid-dle.',
      'From a stream so small and clear comes a riv-er far and near, and a friend-ship starts with just a lit-tle bright smile.',
    ],
  },
  ru_vagon: {
    uk: [
      'Ти́-хо від-пли-ва́-ють хви-ли́-ни у даль,', 'зу́-стрі-чі із ни́-ми не че-ка́й.',
      'І хо-ча́ ми-ну́-ло-го нам тро́-хи жаль,', 'кра́-ще все по-пе́-ре-ду, ти знай.',
      'Сте́-ле-ться, сте́-ле-ться до́-вга до-рі́-жень-ка, аж до са-мо́-го не-бо-кра́-ю ве-де́.',
      'Ко́-жно-му, ко́-жно-му ві́-ри-ться у ща́-стя, і мчить у да-ле́-чінь ва-го́н го-лу-би́й.',
    ],
    en: [
      'Slow-ly all the min-utes drift so far a-way,', 'you will nev-er meet those times a-gain.',
      'Though we miss the days that slipped a-way from us,', 'all the best is still a-head, my friend.',
      'Roll-ing on, roll-ing on, far runs the road a-head, un-til it meets the blue sky far out of sight.',
      'Ev-ery-one, ev-ery-one dreams of a bright new day, roll-ing on, roll-ing on, blue train in the light.',
    ],
  },
};

export function singWords(song: ParsedSong, lines: string[], lang: NpcSpeechLanguage) {
  const words = lines.join('\n').replace(/[,.:?!…«»“”]/gu, '');
  const tokens = [...words.matchAll(/[^\s-]+/gu)];
  let cursor = 0, text = '';
  const notes = song.notes.map(note => {
    if (note.midi === undefined) return note;
    const token = tokens[cursor++];
    if (!token) throw Error('Missing sung syllable at note ' + note.line);
    const separator = words[token.index - 1];
    if (separator && separator !== '-') text += separator;
    const from = text.length;
    text += token[0].replaceAll('_', ' ');
    return { ...note, from, to: text.length };
  });
  if (cursor !== tokens.length) throw Error('Sung syllable count does not match the score');
  return {
    song: { ...song, lang, notes, text },
    lines: lines.map(line => line.replace(/[-\u0301]/gu, '').replaceAll('_', ' ')),
  };
}

const latin: Record<string, string> = {
  а: 'a', б: 'b', в: 'v', г: 'h', ґ: 'g', д: 'd', е: 'e', є: 'ye', ж: 'zh', з: 'z',
  и: 'y', і: 'i', ї: 'yi', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p',
  р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'kh', ц: 'ts', ч: 'ch', ш: 'sh',
  щ: 'shch', ь: '', ю: 'yu', я: 'ya',
};

export function vocalCaption(line: string, language: NpcSpeechLanguage) {
  if (language === 'ru') return line.replaceAll('і', 'и').replaceAll('І', 'И').replaceAll('е', 'э')
    .replaceAll('є', 'е').replaceAll('ї', 'йи').replaceAll('ґ', 'г');
  if (language !== 'en') return line;
  return line.replaceAll('А-вім-ма-ве', 'A-wim-ma-we').replace(/[а-яіїєґ]/giu, ch => {
    const lower = ch.toLowerCase();
    const sound = latin[lower] ?? ch;
    return lower === ch ? sound : sound.charAt(0).toUpperCase() + sound.slice(1);
  });
}
