import { registerPlugin } from '@capacitor/core';
import type { FaceBox } from '../types.ts';
import { isNativeIos } from './iap.ts';

interface VisionPhotoNativePlugin {
  segmentAndDetect(options: { imageBase64: string }): Promise<{
    segmentedBase64: string | null;
    face: FaceBox | null;
    engine: string;
  }>;
  saveImageToPhotos(options: { imageBase64: string }): Promise<{
    saved: boolean;
    error?: string;
  }>;
}

const VisionPhoto = registerPlugin<VisionPhotoNativePlugin>('VisionPhoto');

export async function runNativeVisionCutout(imageBase64: string): Promise<{
  segmentedBase64: string | null;
  face: FaceBox | null;
  engine: 'vision' | 'fallback';
}> {
  if (!isNativeIos()) {
    return { segmentedBase64: null, face: null, engine: 'fallback' };
  }
  try {
    const res = await VisionPhoto.segmentAndDetect({ imageBase64 });
    return {
      segmentedBase64: res.segmentedBase64 || null,
      face: res.face || null,
      engine: res.engine === 'vision' ? 'vision' : 'fallback'
    };
  } catch {
    return { segmentedBase64: null, face: null, engine: 'fallback' };
  }
}

export async function saveImageToIosPhotos(imageBase64: string): Promise<{ saved: boolean; error?: string }> {
  if (!isNativeIos()) {
    return { saved: false, error: 'web' };
  }
  try {
    return await VisionPhoto.saveImageToPhotos({ imageBase64 });
  } catch (e) {
    return { saved: false, error: e instanceof Error ? e.message : String(e) };
  }
}
