export const CURTAIN_STYLES = ['straight', 'italian', 'blinds'] as const;
export type CurtainStyle = typeof CURTAIN_STYLES[number];

export interface CurtainSettings {
  style: CurtainStyle;
  open: boolean;
}

export function isCurtainSettings(value: unknown): value is CurtainSettings {
  return !!value && typeof value === 'object' &&
    'style' in value && CURTAIN_STYLES.some(style => style === value.style) &&
    'open' in value && typeof value.open === 'boolean';
}

const LIGHT_THROUGH_CURTAIN: Record<CurtainStyle, readonly [number, number]> = {
  straight: [0.12, 0.91],
  italian: [0.38, 0.78],
  blinds: [0.13, 0.88],
};

/** Four intervals across the animation limit how often the room light map is recomposed. */
export function curtainLightTransmission(style: CurtainStyle, openness: number): number {
  const [closed, open] = LIGHT_THROUGH_CURTAIN[style];
  return closed + (open - closed) * (Math.round(openness * 4) / 4);
}
