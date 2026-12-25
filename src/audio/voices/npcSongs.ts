export const NPC_SONGS = {
  uk_tin: { title: 'Чия це тінь?', lang: 'uk' },
  uk_kyshenia: { title: 'Дірява кишеня', lang: 'uk' },
  uk_pam: { title: 'Пам пам', lang: 'uk' },
  uk_birthday: { title: 'Пам пам — Happy Birthday', lang: 'uk' },
  uk_entertainer: { title: 'The Entertainer — Джоплін', lang: 'uk' },
  uk_turkish: { title: 'Турецький марш — Моцарт', lang: 'uk' },
  uk_cancan: { title: 'Канкан — Оффенбах', lang: 'uk' },
  ru_ulybka: { title: 'Улыбка', lang: 'ru' },
  ru_vagon: { title: 'Голубой вагон', lang: 'ru' },
  uk_shchedryk: { title: 'Щедрик — Леонтович', lang: 'uk' },
  uk_oiia: { title: 'W&W — OIIA OIIA (Spinning Cat)', lang: 'uk' },
  uk_axel: { title: 'Crazy Frog — Axel F', lang: 'uk' },
  uk_blue: { title: 'Eiffel 65 — Blue', lang: 'uk' },
  uk_dragostea: { title: 'O-Zone — Dragostea Din Tei', lang: 'uk' },
  uk_lion: { title: 'The Lion Sleeps Tonight', lang: 'uk' },
  uk_korobeiniki: { title: 'Коробейники', lang: 'uk' },
  uk_happy: { title: 'Don’t Worry, Be Happy', lang: 'uk' },
  uk_hampster: { title: 'The Hampsterdance Song', lang: 'uk' },
  uk_ieva: { title: "Holly Dolly — Dolly Song (Ieva’s Polka)", lang: 'uk' },
  uk_lonely: { title: 'Bobby Vinton — Mr. Lonely', lang: 'uk' },
  uk_pidmanula: { title: 'Ти ж мене підманула', lang: 'uk' },
} as const;

export type NpcSongId = keyof typeof NPC_SONGS;

const titles: Record<'uk' | 'en' | 'ru', Partial<Record<NpcSongId, string>>> = {
  uk: { ru_ulybka: 'Усмішка', ru_vagon: 'Блакитний вагон' },
  en: {
    uk_tin: 'Whose Shadow Is This?', uk_kyshenia: 'A Hole in My Pocket',
    ru_ulybka: 'A Smile', ru_vagon: 'The Blue Train',
    uk_pam: 'Pam Pam', uk_birthday: 'Pam Pam — Happy Birthday',
    uk_entertainer: 'The Entertainer — Joplin', uk_turkish: 'Turkish March — Mozart',
    uk_cancan: 'Can-Can — Offenbach', uk_shchedryk: 'Shchedryk — Leontovych',
    uk_korobeiniki: 'Korobeiniki', uk_pidmanula: 'You Tricked Me',
  },
  ru: {
    uk_tin: 'Чья это тень?', uk_kyshenia: 'Дырявый карман',
    uk_entertainer: 'The Entertainer — Джоплин', uk_turkish: 'Турецкий марш — Моцарт',
    uk_shchedryk: 'Щедрик — Леонтович', uk_pidmanula: 'Ты ж меня обманула',
  },
};

export function songTitle(id: NpcSongId, language: keyof typeof titles) {
  return titles[language][id] ?? NPC_SONGS[id].title;
}
