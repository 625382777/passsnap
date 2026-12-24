import type {
  BackdropId,
  ComplianceItem,
  ComplianceReport,
  DocumentSpec,
  FaceBox,
  PaperFormat,
  PhotoEditParams
} from '../types.ts';
import { BACKDROPS } from '../data/specs.ts';

export const SAMPLE_PORTRAIT_FACE: FaceBox = {
  x: 0.335,
  y: 0.21,
  width: 0.33,
  height: 0.425
};

export interface SheetGrid {
  cols: number;
  rows: number;
  total: number;
  rotated: boolean;
  tileWpx: number;
  tileHpx: number;
  gapPx: number;
  startX: number;
  startY: number;
}

export function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

export function resolveBackdropHex(backdropId: BackdropId, customHex: string): string | null {
  if (backdropId === 'original') return null;
  if (backdropId === 'custom') {
    return /^#[0-9a-fA-F]{6}$/.test(customHex) ? customHex : '#438EDB';
  }
  const found = BACKDROPS.find((b) => b.id === backdropId);
  return found?.hex ?? '#FFFFFF';
}

export function computeAutoFitTransform(
  imgW: number,
  imgH: number,
  spec: DocumentSpec,
  face: FaceBox | null
): Pick<PhotoEditParams, 'zoom' | 'offsetX' | 'offsetY' | 'rotationDeg'> {
  if (!face || imgW <= 0 || imgH <= 0 || spec.widthPx <= 0 || spec.heightPx <= 0) {
    return { zoom: 1, offsetX: 0, offsetY: 0, rotationDeg: 0 };
  }
  const coverScale = Math.max(spec.widthPx / imgW, spec.heightPx / imgH);
  const targetHeadRatio = (spec.minHeadRatio + spec.maxHeadRatio) / 2;
  const rawZoom = (targetHeadRatio * spec.heightPx) / Math.max(1, face.height * imgH * coverScale);
  const zoom = clamp(Math.round(rawZoom * 100) / 100, 0.55, 2.8);

  const drawW = imgW * coverScale * zoom;
  const drawH = imgH * coverScale * zoom;

  const faceCenterX = face.x + face.width / 2;
  const offsetX = clamp(-((faceCenterX - 0.5) * drawW) / spec.widthPx, -0.45, 0.45);

  const targetEye = (spec.eyeFromTopMin + spec.eyeFromTopMax) / 2;
  const actualHeadRatio = (face.height * drawH) / spec.heightPx;
  const minTop = Math.max(0.05, 1 - actualHeadRatio - 0.08);
  const desiredCrownTop = clamp(targetEye - 0.48 * actualHeadRatio, 0.05, Math.max(0.06, minTop));
  const offsetY = clamp(
    desiredCrownTop - 0.5 - ((face.y - 0.5) * drawH) / spec.heightPx,
    -0.45,
    0.45
  );

  return {
    zoom,
    offsetX: Math.round(offsetX * 1000) / 1000,
    offsetY: Math.round(offsetY * 1000) / 1000,
    rotationDeg: 0
  };
}

export function evaluateCompliance(
  imgW: number,
  imgH: number,
  spec: DocumentSpec,
  face: FaceBox | null,
  params: PhotoEditParams,
  backdropId: BackdropId,
  lightingBias = 0
): ComplianceReport {
  const coverScale = Math.max(spec.widthPx / Math.max(1, imgW), spec.heightPx / Math.max(1, imgH));
  const totalScale = coverScale * params.zoom;
  const effectiveSourceW = spec.widthPx / Math.max(0.05, totalScale);
  const effectiveSourceH = spec.heightPx / Math.max(0.05, totalScale);
  const effDpi = Math.round(
    spec.dpi * Math.min(effectiveSourceW / spec.widthPx, effectiveSourceH / spec.heightPx)
  );

  const items: ComplianceItem[] = [];

  // 1. Resolution check
  if (imgW <= 0 || imgH <= 0) {
    items.push({ id: 'resolution', status: 'fail', valueText: '0 DPI' });
  } else if (effDpi >= Math.round(spec.dpi * 0.9)) {
    items.push({ id: 'resolution', status: 'pass', valueText: `${Math.min(600, effDpi)} DPI` });
  } else if (effDpi >= 180) {
    items.push({ id: 'resolution', status: 'warn', valueText: `${effDpi} DPI` });
  } else {
    items.push({ id: 'resolution', status: 'fail', valueText: `${effDpi} DPI` });
  }

  // 2. Crown-to-chin head ratio
  const drawW = imgW * totalScale;
  const drawH = imgH * totalScale;
  let headRatio = 0;
  let faceCx = 0.5;
  let crownTop = 0.1;

  if (face && imgW > 0 && imgH > 0) {
    headRatio = (face.height * drawH) / spec.heightPx;
    const cxImg = spec.widthPx * (0.5 + params.offsetX);
    const cyImg = spec.heightPx * (0.5 + params.offsetY);
    faceCx = (cxImg + (face.x + face.width / 2 - 0.5) * drawW) / spec.widthPx;
    crownTop = (cyImg + (face.y - 0.5) * drawH) / spec.heightPx;
  }

  const headPct = Math.round(headRatio * 100);
  if (!face) {
    items.push({ id: 'headRatio', status: 'warn', valueText: '--' });
  } else if (headRatio >= spec.minHeadRatio - 0.015 && headRatio <= spec.maxHeadRatio + 0.015) {
    items.push({ id: 'headRatio', status: 'pass', valueText: `${headPct}%` });
  } else if (headRatio >= spec.minHeadRatio - 0.08 && headRatio <= spec.maxHeadRatio + 0.08) {
    items.push({ id: 'headRatio', status: 'warn', valueText: `${headPct}%` });
  } else {
    items.push({ id: 'headRatio', status: 'fail', valueText: `${headPct}%` });
  }

  // 3. Centering & top headroom
  const dx = Math.abs(faceCx - 0.5);
  const headBottom = crownTop + headRatio;
  if (!face) {
    items.push({ id: 'centering', status: 'warn', valueText: '--' });
  } else if (dx <= 0.05 && crownTop >= 0.03 && headBottom <= 0.96) {
    items.push({ id: 'centering', status: 'pass', valueText: `${Math.round(crownTop * 100)}%` });
  } else if (dx <= 0.1 && crownTop >= 0.01 && headBottom <= 0.99) {
    items.push({ id: 'centering', status: 'warn', valueText: `${Math.round(crownTop * 100)}%` });
  } else {
    items.push({ id: 'centering', status: 'fail', valueText: `${Math.round(dx * 100)}%` });
  }

  // 4. Lighting symmetry & brightness
  const brightShift = Math.abs(params.brightness) / 60 + lightingBias;
  if (brightShift <= 0.25 && params.brightness >= -15) {
    items.push({ id: 'lighting', status: 'pass' });
  } else if (brightShift <= 0.5) {
    items.push({ id: 'lighting', status: 'warn' });
  } else {
    items.push({ id: 'lighting', status: 'fail' });
  }

  // 5. Official backdrop rule
  if (spec.recommendedBackdrops.includes(backdropId)) {
    items.push({ id: 'backdrop', status: 'pass' });
  } else if (backdropId === 'original') {
    items.push({ id: 'backdrop', status: 'warn' });
  } else {
    items.push({ id: 'backdrop', status: 'warn' });
  }

  const pts = items.reduce((acc, it) => acc + (it.status === 'pass' ? 20 : it.status === 'warn' ? 12 : 4), 0);
  const hasFail = items.some((i) => i.status === 'fail');
  const hasWarn = items.some((i) => i.status === 'warn');
  return {
    score: clamp(pts, 0, 100),
    overall: hasFail ? 'fail' : hasWarn ? 'warn' : 'pass',
    items
  };
}

export function computeSheetGrid(
  paper: PaperFormat,
  spec: DocumentSpec,
  gapMm = 2.5
): SheetGrid {
  const dpi = 300;
  const mmToPx = (mm: number) => Math.round((mm * dpi) / 25.4);
  const safeGapMm = clamp(gapMm, 0, 10);
  const gapPx = mmToPx(safeGapMm);
  const marginMm = 4;

  const calc = (wMm: number, hMm: number, rotated: boolean): SheetGrid => {
    const usableW = paper.widthMm - marginMm * 2;
    const usableH = paper.heightMm - marginMm * 2;
    const cols = Math.max(1, Math.floor((usableW + safeGapMm) / (wMm + safeGapMm)));
    const rows = Math.max(1, Math.floor((usableH + safeGapMm) / (hMm + safeGapMm)));
    const tileWpx = Math.min(paper.widthPx, mmToPx(wMm));
    const tileHpx = Math.min(paper.heightPx, mmToPx(hMm));
    const usedW = cols * tileWpx + (cols - 1) * gapPx;
    const usedH = rows * tileHpx + (rows - 1) * gapPx;
    const actualCols = usedW <= paper.widthPx ? cols : Math.max(1, cols - 1);
    const actualRows = usedH <= paper.heightPx ? rows : Math.max(1, rows - 1);
    const finalW = actualCols * tileWpx + (actualCols - 1) * gapPx;
    const finalH = actualRows * tileHpx + (actualRows - 1) * gapPx;
    return {
      cols: actualCols,
      rows: actualRows,
      total: actualCols * actualRows,
      rotated,
      tileWpx,
      tileHpx,
      gapPx,
      startX: Math.max(0, Math.round((paper.widthPx - finalW) / 2)),
      startY: Math.max(0, Math.round((paper.heightPx - finalH) / 2))
    };
  };

  const upright = calc(spec.widthMm, spec.heightMm, false);
  const sideways = calc(spec.heightMm, spec.widthMm, true);
  if (Math.abs(spec.widthMm - spec.heightMm) < 0.5) return upright;
  return sideways.total > upright.total ? sideways : upright;
}

export function dataUrlByteLength(dataUrl: string): number {
  const comma = dataUrl.indexOf(',');
  if (comma < 0) return dataUrl.length;
  const b64 = dataUrl.slice(comma + 1);
  const padding = b64.endsWith('==') ? 2 : b64.endsWith('=') ? 1 : 0;
  return Math.max(0, Math.floor((b64.length * 3) / 4) - padding);
}

// ---------- Browser Canvas Helpers (called only inside DOM environment) ----------

export function createSamplePortraitDataUrl(): string {
  const w = 600;
  const h = 750;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  // Distinguishable pale slate studio wall (isolated cleanly from portrait & white shirt)
  const bg = ctx.createLinearGradient(0, 0, w, h);
  bg.addColorStop(0, '#cbd5e1');
  bg.addColorStop(1, '#bcc8d8');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  // Dark charcoal blazer shoulders (extends cleanly to bottom edge, enclosing crisp white collar)
  ctx.fillStyle = '#1f2937';
  ctx.beginPath();
  ctx.moveTo(76, h);
  ctx.quadraticCurveTo(96, 515, 226, 488);
  ctx.lineTo(374, 488);
  ctx.quadraticCurveTo(504, 515, 524, h);
  ctx.closePath();
  ctx.fill();

  // Suit lapels shading
  ctx.fillStyle = '#111827';
  ctx.beginPath();
  ctx.moveTo(222, 488);
  ctx.lineTo(300, 680);
  ctx.lineTo(188, 660);
  ctx.closePath();
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(378, 488);
  ctx.lineTo(300, 680);
  ctx.lineTo(412, 660);
  ctx.closePath();
  ctx.fill();

  // White shirt V-collar inside blazer (isolated from outer wall so flood-fill keeps it pure!)
  ctx.fillStyle = '#f8fafc';
  ctx.beginPath();
  ctx.moveTo(234, 488);
  ctx.lineTo(300, 650);
  ctx.lineTo(366, 488);
  ctx.closePath();
  ctx.fill();

  // Tie
  ctx.fillStyle = '#2563eb';
  ctx.beginPath();
  ctx.moveTo(286, 525);
  ctx.lineTo(314, 525);
  ctx.lineTo(309, 646);
  ctx.lineTo(300, 662);
  ctx.lineTo(291, 646);
  ctx.closePath();
  ctx.fill();

  // Neck
  const neckGrad = ctx.createLinearGradient(255, 420, 345, 520);
  neckGrad.addColorStop(0, '#eac0a2');
  neckGrad.addColorStop(1, '#dcad8c');
  ctx.fillStyle = neckGrad;
  ctx.beginPath();
  ctx.roundRect(256, 415, 88, 108, 22);
  ctx.fill();

  // Chin shadow on neck
  ctx.fillStyle = 'rgba(140, 82, 52, 0.22)';
  ctx.beginPath();
  ctx.ellipse(300, 466, 56, 22, 0, 0, Math.PI * 2);
  ctx.fill();

  // Ears
  ctx.fillStyle = '#e7b999';
  ctx.beginPath();
  ctx.ellipse(199, 326, 17, 32, -0.06, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.ellipse(401, 326, 17, 32, 0.06, 0, Math.PI * 2);
  ctx.fill();

  // Hair base back layer
  ctx.fillStyle = '#1e2430';
  ctx.beginPath();
  ctx.ellipse(300, 266, 108, 118, 0, 0, Math.PI * 2);
  ctx.fill();

  // Head / Face contour
  const faceGrad = ctx.createRadialGradient(288, 300, 24, 300, 332, 132);
  faceGrad.addColorStop(0, '#f4cfb6');
  faceGrad.addColorStop(0.75, '#eac0a2');
  faceGrad.addColorStop(1, '#dfa988');
  ctx.fillStyle = faceGrad;
  ctx.beginPath();
  ctx.ellipse(300, 326, 95, 132, 0, 0, Math.PI * 2);
  ctx.fill();

  // Hair top wave
  ctx.fillStyle = '#1a202c';
  ctx.beginPath();
  ctx.moveTo(203, 294);
  ctx.quadraticCurveTo(204, 158, 304, 154);
  ctx.quadraticCurveTo(400, 158, 397, 292);
  ctx.quadraticCurveTo(372, 224, 314, 218);
  ctx.quadraticCurveTo(240, 214, 203, 294);
  ctx.fill();

  // Eyebrows
  ctx.strokeStyle = '#1f2937';
  ctx.lineWidth = 6.5;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(234, 296);
  ctx.quadraticCurveTo(256, 287, 278, 294);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(322, 294);
  ctx.quadraticCurveTo(344, 287, 366, 296);
  ctx.stroke();

  // Eyes (left & right with sclera + dark iris + catchlight)
  for (const ex of [256, 344]) {
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.ellipse(ex, 318, 17, 9, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#271e1a';
    ctx.beginPath();
    ctx.arc(ex, 318, 7.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(ex - 2.3, 315.6, 2.2, 0, Math.PI * 2);
    ctx.fill();
  }

  // Nose bridge & tip
  ctx.strokeStyle = 'rgba(165, 108, 76, 0.45)';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(300, 318);
  ctx.lineTo(297, 364);
  ctx.quadraticCurveTo(302, 372, 311, 366);
  ctx.stroke();

  // Subtle neutral closed-mouth expression
  ctx.strokeStyle = '#b96f62';
  ctx.lineWidth = 4.2;
  ctx.beginPath();
  ctx.moveTo(274, 405);
  ctx.quadraticCurveTo(300, 412, 326, 405);
  ctx.stroke();

  return canvas.toDataURL('image/png');
}

export function loadHtmlImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Failed to load image'));
    img.src = src;
  });
}

export function normalizeImageFile(file: File, maxDim = 1600): Promise<string> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      try {
        const scale = Math.min(1, maxDim / Math.max(img.naturalWidth || img.width, img.naturalHeight || img.height));
        const w = Math.max(1, Math.round((img.naturalWidth || img.width) * scale));
        const h = Math.max(1, Math.round((img.naturalHeight || img.height) * scale));
        const c = document.createElement('canvas');
        c.width = w;
        c.height = h;
        const ctx = c.getContext('2d')!;
        ctx.drawImage(img, 0, 0, w, h);
        URL.revokeObjectURL(url);
        resolve(c.toDataURL('image/jpeg', 0.94));
      } catch (e) {
        URL.revokeObjectURL(url);
        reject(e);
      }
    };
    img.onerror = (e) => {
      URL.revokeObjectURL(url);
      reject(e);
    };
    img.src = url;
  });
}

export function segmentByFloodFill(
  img: HTMLImageElement,
  tolerance: number,
  feather: number,
  faceBox?: FaceBox | null
): { canvas: HTMLCanvasElement; lightingBias: number } {
  const natW = img.naturalWidth || img.width;
  const natH = img.naturalHeight || img.height;
  const maxWork = 960;
  const scale = Math.min(1, maxWork / Math.max(1, natW, natH));
  const w = Math.max(1, Math.round(natW * scale));
  const h = Math.max(1, Math.round(natH * scale));

  const work = document.createElement('canvas');
  work.width = w;
  work.height = h;
  const ctx = work.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(img, 0, 0, w, h);
  const imgData = ctx.getImageData(0, 0, w, h);
  const px = imgData.data;

  // Estimate lighting symmetry inside face region
  let lightingBias = 0;
  if (faceBox) {
    const fx0 = Math.max(0, Math.floor(faceBox.x * w));
    const fx1 = Math.min(w, Math.ceil((faceBox.x + faceBox.width) * w));
    const fy0 = Math.max(0, Math.floor(faceBox.y * h));
    const fy1 = Math.min(h, Math.ceil((faceBox.y + faceBox.height) * h));
    const fmid = Math.floor((fx0 + fx1) / 2);
    let lSum = 0;
    let lCnt = 0;
    let rSum = 0;
    let rCnt = 0;
    for (let y = fy0; y < fy1; y += 4) {
      for (let x = fx0; x < fx1; x += 4) {
        const i = (y * w + x) * 4;
        const lum = 0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2];
        if (x < fmid) {
          lSum += lum;
          lCnt += 1;
        } else {
          rSum += lum;
          rCnt += 1;
        }
      }
    }
    if (lCnt > 0 && rCnt > 0) {
      const diff = Math.abs(lSum / lCnt - rSum / rCnt);
      lightingBias = clamp((diff - 18) / 80, 0, 0.35);
    }
  }

  // Sample border reference color (median along top & upper side edges)
  const samplesR: number[] = [];
  const samplesG: number[] = [];
  const samplesB: number[] = [];
  for (let x = 0; x < w; x += 6) {
    const i = x * 4;
    samplesR.push(px[i]);
    samplesG.push(px[i + 1]);
    samplesB.push(px[i + 2]);
  }
  for (let y = 0; y < Math.floor(h * 0.65); y += 6) {
    for (const x of [0, w - 1]) {
      const i = (y * w + x) * 4;
      samplesR.push(px[i]);
      samplesG.push(px[i + 1]);
      samplesB.push(px[i + 2]);
    }
  }
  samplesR.sort((a, b) => a - b);
  samplesG.sort((a, b) => a - b);
  samplesB.sort((a, b) => a - b);
  const mid = Math.floor(samplesR.length / 2);
  const refR = samplesR[mid] ?? 220;
  const refG = samplesG[mid] ?? 220;
  const refB = samplesB[mid] ?? 220;

  const total = w * h;
  const isBg = new Uint8Array(total);
  const visited = new Uint8Array(total);
  const queue = new Int32Array(total);
  let head = 0;
  let tail = 0;

  const refThresh = Math.pow(Math.max(10, tolerance * 1.38), 2);
  const stepThresh = Math.pow(Math.max(8, tolerance * 0.72), 2);

  const tryPush = (idx: number, pr: number, pg: number, pb: number, checkStep: boolean) => {
    if (visited[idx]) return;
    const p = idx * 4;
    const dr = px[p] - refR;
    const dg = px[p + 1] - refG;
    const db = px[p + 2] - refB;
    const dRef = dr * dr + dg * dg + db * db;
    if (dRef > refThresh) return;
    if (checkStep) {
      const sr = px[p] - pr;
      const sg = px[p + 1] - pg;
      const sb = px[p + 2] - pb;
      if (sr * sr + sg * sg + sb * sb > stepThresh && dRef > refThresh * 0.5) return;
    }
    visited[idx] = 1;
    isBg[idx] = 1;
    queue[tail++] = idx;
  };

  for (let x = 0; x < w; x++) {
    tryPush(x, refR, refG, refB, false);
  }
  for (let y = 1; y < Math.floor(h * 0.85); y++) {
    tryPush(y * w, refR, refG, refB, false);
    tryPush(y * w + (w - 1), refR, refG, refB, false);
  }

  while (head < tail) {
    const cur = queue[head++];
    const x = cur % w;
    const y = (cur - x) / w;
    const cp = cur * 4;
    const cr = px[cp];
    const cg = px[cp + 1];
    const cb = px[cp + 2];

    if (x > 0) tryPush(cur - 1, cr, cg, cb, true);
    if (x + 1 < w) tryPush(cur + 1, cr, cg, cb, true);
    if (y > 0) tryPush(cur - w, cr, cg, cb, true);
    if (y + 1 < h) tryPush(cur + w, cr, cg, cb, true);
  }

  // Feather mask near edges
  const alpha = new Float32Array(total);
  for (let i = 0; i < total; i++) {
    alpha[i] = isBg[i] ? 0 : 1;
  }

  const passes = Math.max(0, Math.min(4, Math.round(feather)));
  for (let pass = 0; pass < passes; pass++) {
    const next = new Float32Array(alpha);
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const i = y * w + x;
        const sum =
          alpha[i - w - 1] +
          alpha[i - w] +
          alpha[i - w + 1] +
          alpha[i - 1] +
          alpha[i] +
          alpha[i + 1] +
          alpha[i + w - 1] +
          alpha[i + w] +
          alpha[i + w + 1];
        if (sum > 0 && sum < 9) {
          next[i] = sum / 9;
        }
      }
    }
    alpha.set(next);
  }

  for (let i = 0; i < total; i++) {
    px[i * 4 + 3] = Math.round(alpha[i] * px[i * 4 + 3]);
  }
  ctx.putImageData(imgData, 0, 0);
  return { canvas: work, lightingBias };
}

export function renderIdPhotoCanvas(
  sourceImg: CanvasImageSource,
  srcW: number,
  srcH: number,
  spec: DocumentSpec,
  params: PhotoEditParams,
  backdropHex: string | null,
  showGuides = false,
  targetCanvas?: HTMLCanvasElement
): HTMLCanvasElement {
  const out = targetCanvas || document.createElement('canvas');
  if (out.width !== spec.widthPx || out.height !== spec.heightPx) {
    out.width = spec.widthPx;
    out.height = spec.heightPx;
  }
  const ctx = out.getContext('2d')!;
  ctx.clearRect(0, 0, out.width, out.height);

  if (backdropHex) {
    ctx.fillStyle = backdropHex;
    ctx.fillRect(0, 0, out.width, out.height);
  } else {
    ctx.fillStyle = '#f1f5f9';
    ctx.fillRect(0, 0, out.width, out.height);
  }

  const coverScale = Math.max(out.width / Math.max(1, srcW), out.height / Math.max(1, srcH));
  const drawW = srcW * coverScale * params.zoom;
  const drawH = srcH * coverScale * params.zoom;
  const cx = out.width * (0.5 + params.offsetX);
  const cy = out.height * (0.5 + params.offsetY);

  ctx.save();
  ctx.translate(cx, cy);
  if (params.rotationDeg) {
    ctx.rotate((params.rotationDeg * Math.PI) / 180);
  }
  const bPct = 100 + params.brightness;
  const cPct = 100 + params.contrast;
  ctx.filter = `brightness(${bPct}%) contrast(${cPct}%)`;
  ctx.drawImage(sourceImg, -drawW / 2, -drawH / 2, drawW, drawH);
  ctx.restore();

  if (showGuides) {
    drawBiometricOverlay(ctx, out.width, out.height, spec);
  }
  return out;
}

function drawBiometricOverlay(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  spec: DocumentSpec
): void {
  ctx.save();
  const midHead = (spec.minHeadRatio + spec.maxHeadRatio) / 2;
  const midEye = (spec.eyeFromTopMin + spec.eyeFromTopMax) / 2;
  const headPx = midHead * h;
  const crownY = Math.max(h * 0.05, midEye * h - headPx * 0.48);
  const chinY = crownY + headPx;
  const headRx = Math.min(w * 0.28, headPx * 0.36);

  // Subtle dashed head oval
  ctx.strokeStyle = 'rgba(16, 185, 129, 0.72)';
  ctx.lineWidth = Math.max(2, w / 220);
  ctx.setLineDash([8, 6]);
  ctx.beginPath();
  ctx.ellipse(w / 2, (crownY + chinY) / 2, headRx, headPx / 2, 0, 0, Math.PI * 2);
  ctx.stroke();

  // Center vertical crosshair
  ctx.strokeStyle = 'rgba(16, 185, 129, 0.38)';
  ctx.lineWidth = Math.max(1.5, w / 350);
  ctx.setLineDash([4, 6]);
  ctx.beginPath();
  ctx.moveTo(w / 2, h * 0.03);
  ctx.lineTo(w / 2, h * 0.97);
  ctx.stroke();

  // Eye band band
  ctx.fillStyle = 'rgba(16, 185, 129, 0.1)';
  const bandY0 = spec.eyeFromTopMin * h;
  const bandY1 = spec.eyeFromTopMax * h;
  ctx.fillRect(w * 0.14, bandY0, w * 0.72, Math.max(4, bandY1 - bandY0));

  // Eye band lines
  ctx.strokeStyle = 'rgba(16, 185, 129, 0.65)';
  ctx.setLineDash([5, 4]);
  ctx.beginPath();
  ctx.moveTo(w * 0.14, midEye * h);
  ctx.lineTo(w * 0.86, midEye * h);
  ctx.stroke();
  ctx.restore();
}

export function renderPrintSheetCanvas(
  tileCanvas: HTMLCanvasElement,
  paper: PaperFormat,
  spec: DocumentSpec,
  gapMm: number,
  showCutMarks: boolean
): { canvas: HTMLCanvasElement; grid: SheetGrid } {
  const grid = computeSheetGrid(paper, spec, gapMm);
  const sheet = document.createElement('canvas');
  sheet.width = paper.widthPx;
  sheet.height = paper.heightPx;
  const ctx = sheet.getContext('2d')!;

  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, sheet.width, sheet.height);

  for (let r = 0; r < grid.rows; r++) {
    for (let c = 0; c < grid.cols; c++) {
      const tx = grid.startX + c * (grid.tileWpx + grid.gapPx);
      const ty = grid.startY + r * (grid.tileHpx + grid.gapPx);

      ctx.save();
      if (grid.rotated) {
        ctx.translate(tx + grid.tileWpx / 2, ty + grid.tileHpx / 2);
        ctx.rotate(Math.PI / 2);
        ctx.drawImage(tileCanvas, -grid.tileHpx / 2, -grid.tileWpx / 2, grid.tileHpx, grid.tileWpx);
      } else {
        ctx.drawImage(tileCanvas, tx, ty, grid.tileWpx, grid.tileHpx);
      }
      ctx.restore();

      // Subtle hairline edge border
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.45)';
      ctx.lineWidth = 1;
      ctx.strokeRect(tx + 0.5, ty + 0.5, grid.tileWpx - 1, grid.tileHpx - 1);

      if (showCutMarks) {
        const mark = 10;
        ctx.strokeStyle = 'rgba(51, 65, 85, 0.72)';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        // top-left
        ctx.moveTo(tx - mark, ty);
        ctx.lineTo(tx - 2, ty);
        ctx.moveTo(tx, ty - mark);
        ctx.lineTo(tx, ty - 2);
        // top-right
        ctx.moveTo(tx + grid.tileWpx + 2, ty);
        ctx.lineTo(tx + grid.tileWpx + mark, ty);
        ctx.moveTo(tx + grid.tileWpx, ty - mark);
        ctx.lineTo(tx + grid.tileWpx, ty - 2);
        // bottom-left
        ctx.moveTo(tx - mark, ty + grid.tileHpx);
        ctx.lineTo(tx - 2, ty + grid.tileHpx);
        ctx.moveTo(tx, ty + grid.tileHpx + 2);
        ctx.lineTo(tx, ty + grid.tileHpx + mark);
        // bottom-right
        ctx.moveTo(tx + grid.tileWpx + 2, ty + grid.tileHpx);
        ctx.lineTo(tx + grid.tileWpx + mark, ty + grid.tileHpx);
        ctx.moveTo(tx + grid.tileWpx, ty + grid.tileHpx + 2);
        ctx.lineTo(tx + grid.tileWpx, ty + grid.tileHpx + mark);
        ctx.stroke();
      }
    }
  }

  // Ruler caption cleanly centered in bottom margin if sufficient clearance exists
  const bottomY = grid.startY + grid.rows * grid.tileHpx + (grid.rows - 1) * grid.gapPx;
  const bottomRoom = sheet.height - bottomY;
  if (bottomRoom >= 48) {
    ctx.fillStyle = '#475569';
    ctx.font = 'bold 22px system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(
      `PassSnap · ${spec.widthMm}×${spec.heightMm}mm @ 300 DPI · Print 100% Actual Size`,
      sheet.width / 2,
      bottomY + 34
    );
  }

  return { canvas: sheet, grid };
}

export function encodeJpegUnderKb(
  canvas: HTMLCanvasElement,
  targetKb: number
): { dataUrl: string; bytes: number; qualityUsed: number } {
  const limitBytes = Math.max(10, targetKb) * 1024;
  // Flatten transparent areas onto crisp white for JPEG safety
  const flat = document.createElement('canvas');
  flat.width = canvas.width;
  flat.height = canvas.height;
  const fctx = flat.getContext('2d')!;
  fctx.fillStyle = '#FFFFFF';
  fctx.fillRect(0, 0, flat.width, flat.height);
  fctx.drawImage(canvas, 0, 0);

  let lo = 0.25;
  let hi = 0.96;
  let bestUrl = flat.toDataURL('image/jpeg', 0.92);
  let bestBytes = dataUrlByteLength(bestUrl);
  let bestQ = 0.92;

  if (bestBytes <= limitBytes) {
    return { dataUrl: bestUrl, bytes: bestBytes, qualityUsed: bestQ };
  }

  for (let i = 0; i < 8; i++) {
    const mid = Math.round(((lo + hi) / 2) * 100) / 100;
    const candidate = flat.toDataURL('image/jpeg', mid);
    const bytes = dataUrlByteLength(candidate);
    if (bytes <= limitBytes) {
      bestUrl = candidate;
      bestBytes = bytes;
      bestQ = mid;
      lo = mid;
    } else {
      hi = mid;
    }
  }

  if (bestBytes > limitBytes) {
    const minCandidate = flat.toDataURL('image/jpeg', 0.25);
    return {
      dataUrl: minCandidate,
      bytes: dataUrlByteLength(minCandidate),
      qualityUsed: 0.25
    };
  }
  return { dataUrl: bestUrl, bytes: bestBytes, qualityUsed: bestQ };
}
