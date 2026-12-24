export type Lang = 'en' | 'zh-Hans' | 'zh-Hant';

export type BackdropId =
  | 'original'
  | 'white'
  | 'off_white'
  | 'light_grey'
  | 'passport_blue'
  | 'sky_blue'
  | 'official_red'
  | 'custom';

export type PaperId = '4x6' | 'l_size' | '5x7' | 'a4';

export type SpecRegion = 'us' | 'asia' | 'eu' | 'other' | 'custom';

export interface DocumentSpec {
  id: string;
  flag: string;
  region: SpecRegion;
  nameEn: string;
  nameZhHans: string;
  nameZhHant: string;
  tagEn: string;
  tagZhHans: string;
  tagZhHant: string;
  widthMm: number;
  heightMm: number;
  dpi: number;
  widthPx: number;
  heightPx: number;
  minHeadRatio: number;
  maxHeadRatio: number;
  eyeFromTopMin: number;
  eyeFromTopMax: number;
  recommendedBackdrops: BackdropId[];
  defaultBackdrop: BackdropId;
  maxKb?: number;
  popular?: boolean;
}

export interface BackdropOption {
  id: BackdropId;
  hex: string | null;
  proRequired: boolean;
}

export interface PaperFormat {
  id: PaperId;
  widthMm: number;
  heightMm: number;
  widthPx: number;
  heightPx: number;
  costHintEn: string;
  costHintZhHans: string;
  costHintZhHant: string;
}

export interface FaceBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export type ComplianceCheckId = 'resolution' | 'headRatio' | 'centering' | 'lighting' | 'backdrop';
export type ComplianceStatus = 'pass' | 'warn' | 'fail';

export interface ComplianceItem {
  id: ComplianceCheckId;
  status: ComplianceStatus;
  valueText?: string;
}

export interface ComplianceReport {
  score: number;
  overall: ComplianceStatus;
  items: ComplianceItem[];
}

export interface PhotoEditParams {
  zoom: number;
  offsetX: number;
  offsetY: number;
  rotationDeg: number;
  tolerance: number;
  feather: number;
  brightness: number;
  contrast: number;
}

export interface SavedProfile extends PhotoEditParams {
  id: string;
  label: string;
  specId: string;
  backdropId: BackdropId;
  customHex: string;
  thumbnailDataUrl: string;
  sourceDataUrl: string;
  faceBox: FaceBox | null;
  updatedAtIso: string;
}

export interface AppState extends PhotoEditParams {
  lang: Lang;
  isPro: boolean;
  selectedSpecId: string;
  customWidthMm: number;
  customHeightMm: number;
  backdropId: BackdropId;
  customHex: string;
  paperId: PaperId;
  printGapMm: number;
  showCutMarks: boolean;
  targetKb: number;
  savedProfiles: SavedProfile[];
  exportsCount: number;
}
