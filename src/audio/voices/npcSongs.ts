export const NPC_SONGS = {
  uk_tin: { title: 'Чия це тінь?', lang: 'uk' },
  uk_kyshenia: { title: 'Дірява кишеня', lang: 'uk' },
  ru_ulybka: { title: 'Улыбка', lang: 'ru' },
  ru_vagon: { title: 'Голубой вагон', lang: 'ru' },
} as const;

export type NpcSongId = keyof typeof NPC_SONGS;
