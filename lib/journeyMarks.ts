type Artwork = {
  size: 20 | 21 | 22 | 23 | 24;
  rounded?: boolean;
  dark?: "backdrop" | "invert";
};

export const journeyMarks = {
  amazon: { size: 20 },
  fbk: { size: 22, dark: "backdrop" },
  karakal: { size: 20, rounded: true },
  "monte-ferro": { size: 24 },
  nevegapp: { size: 24 },
  plantalot: { size: 21 },
  segato: { size: 21, dark: "backdrop" },
  unitn: { size: 20, dark: "backdrop" },
  uva: { size: 20, rounded: true, dark: "invert" },
} satisfies Record<string, Artwork>;

export type JourneyMark = keyof typeof journeyMarks;

export function journeyArtwork(mark: JourneyMark): Artwork {
  return journeyMarks[mark];
}
