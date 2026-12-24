import { Preferences } from '@capacitor/preferences';
import type { AppState, Lang } from './types.ts';

const STORAGE_KEY = 'passsnap_state_v1';

export function detectDefaultLang(): Lang {
  if (typeof navigator !== 'undefined') {
    const raw = (navigator.language || 'en').toLowerCase();
    if (raw.includes('hant') || raw === 'zh-tw' || raw === 'zh-hk' || raw === 'zh-mo') {
      return 'zh-Hant';
    }
    if (raw.startsWith('zh')) {
      return 'zh-Hans';
    }
  }
  return 'en';
}

export function buildDefaultState(qaLang?: string | null, qaPro?: boolean): AppState {
  const lang: Lang =
    qaLang === 'zh-Hans' || qaLang === 'zh-Hant' || qaLang === 'en'
      ? qaLang
      : detectDefaultLang();

  return {
    lang,
    isPro: Boolean(qaPro),
    selectedSpecId: 'us_passport',
    customWidthMm: 35,
    customHeightMm: 45,
    backdropId: 'white',
    customHex: '#438EDB',
    paperId: '4x6',
    printGapMm: 2.5,
    showCutMarks: true,
    zoom: 1,
    offsetX: 0,
    offsetY: 0,
    rotationDeg: 0,
    tolerance: 34,
    feather: 2,
    brightness: 4,
    contrast: 4,
    targetKb: 240,
    savedProfiles: [],
    exportsCount: 0
  };
}

export async function loadAppState(): Promise<AppState> {
  if (import.meta.env.VITE_QA_BUILD === '1' && typeof window !== 'undefined') {
    const params = new URLSearchParams(window.location.search);
    const shot = params.get('shot');
    const langParam = params.get('lang');
    const qaPro = params.get('pro') === '1';
    if (shot) {
      const seeded = buildDefaultState(langParam, qaPro);
      if (shot === 'print') seeded.backdropId = 'white';
      if (shot === 'cutout') seeded.backdropId = 'passport_blue';
      return seeded;
    }
  }

  try {
    const { value } = await Preferences.get({ key: STORAGE_KEY });
    if (value) {
      const parsed = JSON.parse(value) as Partial<AppState>;
      const base = buildDefaultState();
      return {
        ...base,
        ...parsed,
        savedProfiles: Array.isArray(parsed.savedProfiles) ? parsed.savedProfiles : []
      };
    }
  } catch {
    // Fallback to defaults if storage unavailable
  }
  return buildDefaultState();
}

export async function saveAppState(state: AppState): Promise<void> {
  try {
    await Preferences.set({ key: STORAGE_KEY, value: JSON.stringify(state) });
  } catch {
    // Ignore storage quota errors cleanly
  }
}
