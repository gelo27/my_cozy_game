export const NPC_SONGS = {
  ru_ulybka: 'Улыбка',
  ru_vagon: 'Голубой вагон',
} as const;

export type NpcSongId = keyof typeof NPC_SONGS;
