export type SealKey =
  | 'rat'
  | 'ox'
  | 'tiger'
  | 'hare'
  | 'dragon'
  | 'snake'
  | 'horse'
  | 'ram'
  | 'monkey'
  | 'bird'
  | 'dog'
  | 'boar'
  | 'mizunoe'
  | 'gassho';

export interface SealDefinition {
  classId: number;
  key: SealKey;
  kanji: string;
  zhName: string;
  jpRomaji: string;
  /** Keyboard shortcut hint for mouse/keyboard fallback */
  hotkey: string;
  imagePath: string;
  tip: string;
}

export type JutsuElement = 'fire' | 'water';

export type JutsuId =
  | 'katon_gokakyu'
  | 'katon_hosenka'
  | 'katon_ryuka'
  | 'suiton_mizurappa'
  | 'suiton_suikodan'
  | 'suiton_suiryudan';

export type SealDifficultyMode = 'quick' | 'standard';

export interface JutsuDefinition {
  id: JutsuId;
  element: JutsuElement;
  name: string;
  jpName: string;
  subtitle: string;
  /** Short 3-4 seal combo for fast play */
  quickSeals: SealKey[];
  /** Authentic longer anime seal sequence */
  standardSeals: SealKey[];
  accentHex: number;
  accentCss: string;
  glowCss: string;
}

export interface SealTrackerSnapshot {
  active: boolean;
  ready: boolean;
  hasDetection: boolean;
  /** Currently seen seal (raw above threshold), or null */
  candidateSeal: SealKey | null;
  candidateScore: number;
  /** Progress 0..1 toward locking the candidateSeal into the sequence */
  holdProgress: number;
  /** Normalized bounding box [0..1] in mirrored webcam view */
  bbox: { x1: number; y1: number; x2: number; y2: number } | null;
  inferenceMs: number;
  source: 'webcam' | 'manual' | 'test';
}
