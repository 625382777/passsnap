import './styles.css';
import { App as CapApp } from '@capacitor/app';
import { StatusBar, Style } from '@capacitor/status-bar';
import { BACKDROPS, DOCUMENT_SPECS, PAPER_FORMATS, resolveSpec } from './data/specs.ts';
import { paperHint, specName, specTag, t } from './i18n.ts';
import {
  clamp,
  computeAutoFitTransform,
  computeSheetGrid,
  createSamplePortraitDataUrl,
  dataUrlByteLength,
  encodeJpegUnderKb,
  evaluateCompliance,
  loadHtmlImage,
  normalizeImageFile,
  renderIdPhotoCanvas,
  renderPrintSheetCanvas,
  resolveBackdropHex,
  SAMPLE_PORTRAIT_FACE,
  segmentByFloodFill
} from './logic/photoEngine.ts';
import {
  buyPro,
  checkProEntitlement,
  DEFAULT_PRICE_DISPLAY,
  fetchProProduct,
  listenEntitlementUpdates,
  restorePro
} from './services/iap.ts';
import { runNativeVisionCutout, saveImageToIosPhotos } from './services/vision.ts';
import { loadAppState, saveAppState } from './storage.ts';
import type { AppState, BackdropId, FaceBox, Lang, PaperId, SavedProfile, SpecRegion } from './types.ts';

type Tab = 'studio' | 'specs' | 'print' | 'vault';

let state: AppState;
let activeTab: Tab = 'studio';
let specSearch = '';
let regionFilter: 'all' | SpecRegion = 'all';
let proPriceDisplay = DEFAULT_PRICE_DISPLAY;
let modalKind: 'none' | 'pro' | 'save_profile' = 'none';
let modalReason = '';

// Active in-memory portrait buffers
let rawPortraitDataUrl = '';
let rawImgEl: HTMLImageElement | null = null;
let cutoutImgEl: HTMLImageElement | HTMLCanvasElement | null = null;
let faceBox: FaceBox | null = SAMPLE_PORTRAIT_FACE;
let lightingBias = 0;
let cutoutEngine: 'vision' | 'canvas' = 'canvas';
let showGuides = true;
let segDebounceTimer: number | null = null;

const appEl = document.getElementById('app')!;
const sheetRoot = document.getElementById('sheet-root')!;
const toastRoot = document.getElementById('toast-root')!;

function esc(v: string | number): string {
  return String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function toast(msg: string): void {
  toastRoot.innerHTML = `<div class="toast">${esc(msg)}</div>`;
  window.setTimeout(() => {
    toastRoot.innerHTML = '';
  }, 2600);
}

function persist(): void {
  void saveAppState(state);
}

function nextLang(cur: Lang): Lang {
  if (cur === 'en') return 'zh-Hans';
  if (cur === 'zh-Hans') return 'zh-Hant';
  return 'en';
}

function closeModal(): void {
  modalKind = 'none';
  modalReason = '';
  sheetRoot.innerHTML = '';
}

function openProModal(reason?: string): void {
  modalKind = 'pro';
  modalReason = reason || '';
  const L = t(state.lang);
  sheetRoot.innerHTML = `
    <div class="sheet-backdrop" id="sheet-bg">
      <div class="sheet-panel">
        <div class="pro-hero">
          <div class="pro-price-badge">${esc(proPriceDisplay)} · ${state.lang === 'en' ? 'One-Time Unlock' : state.lang === 'zh-Hans' ? '一次买断' : '一次買斷'}</div>
          <h2 style="margin:4px 0 6px;font-size:20px;">${esc(L.proTitle)}</h2>
          <p style="margin:0;color:var(--muted);font-size:13px;">${esc(modalReason || L.proSubtitle)}</p>
        </div>
        <ul class="benefit-list">
          ${L.proBenefits.map((b) => `<li>✓ ${esc(b)}</li>`).join('')}
        </ul>
        <button class="cta-primary" id="btn-buy-pro">${esc(L.buyPro)} · ${esc(proPriceDisplay)}</button>
        <div class="cta-row-2">
          <button class="cta-sec" id="btn-restore-pro">${esc(L.restorePro)}</button>
          <button class="cta-sec" id="btn-close-modal">${state.lang === 'en' ? 'Close' : state.lang === 'zh-Hans' ? '暂不' : '關閉'}</button>
        </div>
      </div>
    </div>
  `;

  document.getElementById('sheet-bg')?.addEventListener('click', (e) => {
    if ((e.target as HTMLElement).id === 'sheet-bg') closeModal();
  });
  document.getElementById('btn-close-modal')?.addEventListener('click', closeModal);
  document.getElementById('btn-buy-pro')?.addEventListener('click', async () => {
    const res = await buyPro();
    if (res.status === 'purchased') {
      state.isPro = true;
      persist();
      closeModal();
      toast(t(state.lang).unlockedToast);
      render();
    } else if (res.status === 'unavailable' && res.error) {
      toast(res.error);
    }
  });
  document.getElementById('btn-restore-pro')?.addEventListener('click', async () => {
    const res = await restorePro();
    if (res.restored) {
      state.isPro = true;
      persist();
      closeModal();
      toast(t(state.lang).restoredToast);
      render();
    } else {
      toast(res.error || (state.lang === 'en' ? 'No previous Pro purchase found' : '未找到已购记录'));
    }
  });
}

function openSaveProfileModal(): void {
  if (!state.isPro && state.savedProfiles.length >= 1) {
    openProModal(t(state.lang).proNeedMoreProfiles);
    return;
  }
  modalKind = 'save_profile';
  const L = t(state.lang);
  const spec = resolveSpec(state.selectedSpecId, state.customWidthMm, state.customHeightMm);
  sheetRoot.innerHTML = `
    <div class="sheet-backdrop" id="sheet-bg">
      <div class="sheet-panel">
        <h3 style="margin:0 0 8px;">${esc(L.saveProfileBtn)}</h3>
        <p style="margin:0 0 12px;color:var(--muted);font-size:12.5px;">${esc(specName(spec, state.lang))}</p>
        <input class="text-input" id="input-profile-label" value="${esc(state.lang === 'en' ? 'My Passport Portrait' : state.lang === 'zh-Hans' ? '本人护照底片' : '本人護照底片')}" maxlength="36" />
        <div class="cta-row-2" style="margin-top:14px;">
          <button class="cta-sec" id="btn-close-modal">${state.lang === 'en' ? 'Cancel' : '取消'}</button>
          <button class="cta-primary" id="btn-confirm-save-profile" style="padding:10px;">${state.lang === 'en' ? 'Save' : state.lang === 'zh-Hans' ? '保存' : '儲存'}</button>
        </div>
      </div>
    </div>
  `;
  document.getElementById('sheet-bg')?.addEventListener('click', (e) => {
    if ((e.target as HTMLElement).id === 'sheet-bg') closeModal();
  });
  document.getElementById('btn-close-modal')?.addEventListener('click', closeModal);
  document.getElementById('btn-confirm-save-profile')?.addEventListener('click', () => {
    const inp = document.getElementById('input-profile-label') as HTMLInputElement | null;
    const label = (inp?.value || 'Portrait').trim().slice(0, 36) || 'Portrait';
    const rendered = buildCleanPhotoCanvas(false);
    const thumbCanvas = document.createElement('canvas');
    thumbCanvas.width = 120;
    thumbCanvas.height = Math.max(120, Math.round((120 * spec.heightPx) / spec.widthPx));
    thumbCanvas.getContext('2d')!.drawImage(rendered, 0, 0, thumbCanvas.width, thumbCanvas.height);

    const profile: SavedProfile = {
      id: `prof_${Date.now()}`,
      label,
      specId: state.selectedSpecId,
      backdropId: state.backdropId,
      customHex: state.customHex,
      thumbnailDataUrl: thumbCanvas.toDataURL('image/jpeg', 0.85),
      sourceDataUrl: rawPortraitDataUrl,
      faceBox,
      zoom: state.zoom,
      offsetX: state.offsetX,
      offsetY: state.offsetY,
      rotationDeg: state.rotationDeg,
      tolerance: state.tolerance,
      feather: state.feather,
      brightness: state.brightness,
      contrast: state.contrast,
      updatedAtIso: new Date().toISOString()
    };
    state.savedProfiles = [profile, ...state.savedProfiles].slice(0, 12);
    persist();
    closeModal();
    toast(L.profileSavedToast);
    render();
  });
}

async function loadPortraitSource(dataUrl: string, knownFace?: FaceBox | null, autoFrame = true): Promise<void> {
  rawPortraitDataUrl = dataUrl;
  rawImgEl = await loadHtmlImage(dataUrl);
  cutoutEngine = 'canvas';
  faceBox = knownFace || { x: 0.32, y: 0.19, width: 0.36, height: 0.44 };

  // Try native Apple Vision neural person segmentation on iOS device
  const visionRes = await runNativeVisionCutout(dataUrl);
  if (visionRes.face) {
    faceBox = visionRes.face;
  }
  if (visionRes.segmentedBase64 && visionRes.engine === 'vision') {
    try {
      cutoutImgEl = await loadHtmlImage(visionRes.segmentedBase64);
      cutoutEngine = 'vision';
    } catch {
      recomputeCanvasCutout();
    }
  } else {
    recomputeCanvasCutout();
  }

  if (autoFrame) {
    applyAutoFit();
  }
  render();
}

function recomputeCanvasCutout(): void {
  if (!rawImgEl) return;
  const res = segmentByFloodFill(rawImgEl, state.tolerance, state.feather, faceBox);
  cutoutImgEl = res.canvas;
  lightingBias = res.lightingBias;
}

function applyAutoFit(): void {
  if (!rawImgEl) return;
  const spec = resolveSpec(state.selectedSpecId, state.customWidthMm, state.customHeightMm);
  const w = rawImgEl.naturalWidth || rawImgEl.width;
  const h = rawImgEl.naturalHeight || rawImgEl.height;
  const fit = computeAutoFitTransform(w, h, spec, faceBox);
  state.zoom = fit.zoom;
  state.offsetX = fit.offsetX;
  state.offsetY = fit.offsetY;
  state.rotationDeg = fit.rotationDeg;
  persist();
}

function buildCleanPhotoCanvas(withGuides: boolean): HTMLCanvasElement {
  const spec = resolveSpec(state.selectedSpecId, state.customWidthMm, state.customHeightMm);
  const useOriginal = state.backdropId === 'original';
  const src: CanvasImageSource | null = useOriginal ? rawImgEl : (cutoutImgEl || rawImgEl);
  if (!src) {
    const empty = document.createElement('canvas');
    empty.width = spec.widthPx;
    empty.height = spec.heightPx;
    return empty;
  }
  const srcW =
    src instanceof HTMLImageElement ? src.naturalWidth || src.width : (src as HTMLCanvasElement).width;
  const srcH =
    src instanceof HTMLImageElement ? src.naturalHeight || src.height : (src as HTMLCanvasElement).height;
  const bgHex = resolveBackdropHex(state.backdropId, state.customHex);
  return renderIdPhotoCanvas(src, srcW, srcH, spec, state, bgHex, withGuides);
}

async function exportDataUrl(dataUrl: string, filename: string, successMsg?: string): Promise<void> {
  const iosRes = await saveImageToIosPhotos(dataUrl);
  if (iosRes.saved) {
    state.exportsCount += 1;
    persist();
    toast(successMsg || t(state.lang).savedToast);
    return;
  }
  const a = document.createElement('a');
  a.href = dataUrl;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  state.exportsCount += 1;
  persist();
  toast(successMsg || t(state.lang).savedToast);
}

function drawActiveCanvasPreviews(): void {
  const spec = resolveSpec(state.selectedSpecId, state.customWidthMm, state.customHeightMm);
  const previewEl = document.getElementById('studio-preview') as HTMLCanvasElement | null;
  if (previewEl) {
    const rendered = buildCleanPhotoCanvas(showGuides);
    previewEl.width = rendered.width;
    previewEl.height = rendered.height;
    previewEl.getContext('2d')!.drawImage(rendered, 0, 0);
  }

  const sheetCanvasEl = document.getElementById('sheet-preview') as HTMLCanvasElement | null;
  if (sheetCanvasEl) {
    const paper = PAPER_FORMATS.find((p) => p.id === state.paperId) || PAPER_FORMATS[0];
    const cleanTile = buildCleanPhotoCanvas(false);
    const { canvas } = renderPrintSheetCanvas(cleanTile, paper, spec, state.printGapMm, state.showCutMarks);
    const scale = 360 / canvas.width;
    sheetCanvasEl.width = 360;
    sheetCanvasEl.height = Math.round(canvas.height * scale);
    sheetCanvasEl.getContext('2d')!.drawImage(canvas, 0, 0, sheetCanvasEl.width, sheetCanvasEl.height);
  }
}

function attachPreviewDrag(frame: HTMLElement): void {
  let dragging = false;
  let startX = 0;
  let startY = 0;
  let baseOx = 0;
  let baseOy = 0;

  frame.addEventListener('pointerdown', (e) => {
    dragging = true;
    startX = e.clientX;
    startY = e.clientY;
    baseOx = state.offsetX;
    baseOy = state.offsetY;
    frame.setPointerCapture(e.pointerId);
  });
  frame.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    const rect = frame.getBoundingClientRect();
    const dx = (e.clientX - startX) / Math.max(80, rect.width);
    const dy = (e.clientY - startY) / Math.max(80, rect.height);
    state.offsetX = clamp(Math.round((baseOx + dx) * 1000) / 1000, -0.45, 0.45);
    state.offsetY = clamp(Math.round((baseOy + dy) * 1000) / 1000, -0.45, 0.45);
    drawActiveCanvasPreviews();
  });
  const endDrag = () => {
    if (!dragging) return;
    dragging = false;
    persist();
    renderComplianceOnly();
  };
  frame.addEventListener('pointerup', endDrag);
  frame.addEventListener('pointercancel', endDrag);
}

function currentCompliance() {
  const spec = resolveSpec(state.selectedSpecId, state.customWidthMm, state.customHeightMm);
  const w = rawImgEl ? rawImgEl.naturalWidth || rawImgEl.width : 600;
  const h = rawImgEl ? rawImgEl.naturalHeight || rawImgEl.height : 750;
  return evaluateCompliance(w, h, spec, faceBox, state, state.backdropId, lightingBias);
}

function renderComplianceOnly(): void {
  const wrap = document.getElementById('compliance-card-wrap');
  if (!wrap) return;
  wrap.innerHTML = renderComplianceHtml();
}

function renderComplianceHtml(): string {
  const L = t(state.lang);
  const comp = currentCompliance();
  const statusIcon = (s: string) => (s === 'pass' ? '✓' : s === 'warn' ? '!' : '✕');
  return `
    <div class="card">
      <div class="section-hdr">
        <span class="section-title">${esc(L.complianceTitle)}</span>
        <span class="score-pill ${comp.overall === 'pass' ? '' : 'warn'}">${comp.score}/100 · ${esc(comp.overall === 'pass' ? L.scoreReady : L.scoreCheck)}</span>
      </div>
      <div class="checks-grid">
        ${comp.items
          .map(
            (it) => `
          <div class="check-pill ${it.status}">
            <span>${statusIcon(it.status)} ${esc(L.checkNames[it.id])}</span>
            ${it.valueText ? `<strong>${esc(it.valueText)}</strong>` : ''}
          </div>
        `
          )
          .join('')}
      </div>
    </div>
  `;
}

function countryCodeTag(spec: { id: string; flag: string }): string {
  const prefix = spec.id.split('_')[0].toUpperCase();
  const map: Record<string, string> = {
    US: 'US', JP: 'JP', CN: 'CN', TW: 'TW', HK: 'HK',
    UK: 'UK', SCHENGEN: 'EU', DE: 'DE', FR: 'FR', CA: 'CA',
    AU: 'AU', NZ: 'NZ', KR: 'KR', SG: 'SG', MY: 'MY',
    TH: 'TH', VN: 'VN', IN: 'IN', AE: 'AE', BR: 'BR',
    INTL: 'IDP', LINKEDIN: 'PRO', CUSTOM: 'MM'
  };
  return map[prefix] || 'ID';
}

function renderStudioTab(): string {
  const L = t(state.lang);
  const spec = resolveSpec(state.selectedSpecId, state.customWidthMm, state.customHeightMm);
  const kbTarget = spec.maxKb || state.targetKb || 240;

  return `
    <button class="spec-bar" id="btn-open-specs">
      <div class="spec-main">
        <div class="spec-title"><span class="country-pill">${esc(countryCodeTag(spec))}</span> ${esc(specName(spec, state.lang))}</div>
        <div class="spec-meta">${esc(specTag(spec, state.lang))} · ${spec.dpi} DPI</div>
      </div>
      <span class="spec-change">${esc(L.changeSize)} ▾</span>
    </button>

    <div class="photo-actions">
      <button class="act-btn primary-soft" id="btn-pick-photo">🖼️ ${esc(L.choosePhoto)}</button>
      <button class="act-btn" id="btn-take-photo">📷 ${esc(L.takePhoto)}</button>
      <button class="act-btn" id="btn-sample-photo">✨ ${esc(L.useSample)}</button>
      <input class="hidden-input" type="file" id="file-gallery" accept="image/*" />
      <input class="hidden-input" type="file" id="file-camera" accept="image/*" capture="user" />
    </div>

    <div class="preview-stage">
      <div class="canvas-frame" id="studio-canvas-wrap">
        <canvas id="studio-preview"></canvas>
      </div>
      <div class="stage-toolbar">
        <button class="mini-pill on" id="btn-auto-fit">⌖ ${esc(L.autoFit)}</button>
        <button class="mini-pill ${showGuides ? 'on' : ''}" id="btn-toggle-guides">${esc(showGuides ? L.guidesOn : L.guidesOff)}</button>
      </div>
      <div class="stage-hint">${esc(L.nudgeHint)}</div>
      <div class="engine-badge">${esc(cutoutEngine === 'vision' ? L.visionTag : L.canvasTag)}</div>
    </div>

    <div class="card">
      <div class="section-hdr">
        <span class="section-title">${esc(L.backdropTitle)}</span>
        ${
          state.backdropId === 'custom' && state.isPro
            ? `<input type="color" id="input-custom-hex" value="${esc(state.customHex)}" style="width:36px;height:26px;border:none;background:none;" />`
            : ''
        }
      </div>
      <div class="swatches">
        ${BACKDROPS.map((b) => {
          const locked = b.proRequired && !state.isPro;
          const isOrig = b.id === 'original';
          const bgStyle = isOrig
            ? ''
            : `background:${esc(b.id === 'custom' ? state.customHex : b.hex || '#FFFFFF')};`;
          return `
            <button class="swatch-btn ${state.backdropId === b.id ? 'active' : ''}" data-backdrop="${esc(b.id)}">
              ${locked ? '<span class="lock-tag">PRO</span>' : ''}
              <span class="swatch-dot ${isOrig ? 'orig' : ''}" style="${bgStyle}"></span>
              <span class="swatch-lbl">${esc(L.backdropNames[b.id])}</span>
            </button>
          `;
        }).join('')}
      </div>
    </div>

    <div class="card">
      <div class="section-hdr">
        <span class="section-title">${esc(L.adjustTitle)}</span>
      </div>
      <div class="sliders-grid">
        <div class="slider-item">
          <label><span>${esc(L.zoomLbl)}</span><strong>${Math.round(state.zoom * 100)}%</strong></label>
          <input type="range" id="slider-zoom" min="0.6" max="2.4" step="0.02" value="${state.zoom}" />
        </div>
        <div class="slider-item">
          <label><span>${esc(L.tolLbl)}</span><strong>${state.tolerance}</strong></label>
          <input type="range" id="slider-tolerance" min="10" max="75" step="1" value="${state.tolerance}" />
        </div>
        <div class="slider-item">
          <label><span>${esc(L.featherLbl)}</span><strong>${state.feather} px</strong></label>
          <input type="range" id="slider-feather" min="0" max="4" step="1" value="${state.feather}" />
        </div>
        <div class="slider-item">
          <label><span>${esc(L.brightLbl)}</span><strong>${state.brightness > 0 ? '+' : ''}${state.brightness}%</strong></label>
          <input type="range" id="slider-brightness" min="-25" max="25" step="1" value="${state.brightness}" />
        </div>
        <div class="slider-item" style="grid-column:1 / -1;">
          <label><span>${esc(L.contrastLbl)}</span><strong>${state.contrast > 0 ? '+' : ''}${state.contrast}%</strong></label>
          <input type="range" id="slider-contrast" min="-20" max="25" step="1" value="${state.contrast}" />
        </div>
      </div>
    </div>

    <div id="compliance-card-wrap">
      ${renderComplianceHtml()}
    </div>

    <div class="card">
      <button class="cta-primary" id="btn-export-single">⬇ ${esc(L.exportFreeBtn)}</button>
      <div class="cta-row-2">
        <button class="cta-sec" id="btn-export-kb">🗜️ ${esc(L.exportKbBtn(kbTarget))}</button>
        <button class="cta-sec" id="btn-save-profile">💾 ${esc(L.saveProfileBtn)}</button>
      </div>
    </div>

    <p class="muted-note">${esc(L.privacyBanner)}<br/>${esc(L.legalNote)}</p>
  `;
}

function renderSpecsTab(): string {
  const L = t(state.lang);
  const q = specSearch.trim().toLowerCase();
  const regions: Array<{ id: 'all' | SpecRegion; label: string }> = [
    { id: 'all', label: L.regionAll },
    { id: 'us', label: L.regionUs },
    { id: 'asia', label: L.regionAsia },
    { id: 'eu', label: L.regionEu },
    { id: 'other', label: L.regionOther }
  ];

  const filtered = DOCUMENT_SPECS.filter((s) => {
    if (regionFilter !== 'all' && s.region !== regionFilter) return false;
    if (!q) return true;
    const hay = `${s.nameEn} ${s.nameZhHans} ${s.nameZhHant} ${s.tagEn} ${s.tagZhHans}`.toLowerCase();
    return hay.includes(q);
  });

  return `
    <div class="card">
      <h2 style="margin:0 0 4px;font-size:17px;">${esc(L.specsTitle)}</h2>
      <p style="margin:0 0 10px;color:var(--muted);font-size:12.5px;">${esc(L.specsSub)}</p>
      <input class="search-input" id="input-spec-search" placeholder="${esc(L.searchSpecs)}" value="${esc(specSearch)}" />
      <div class="filter-row">
        ${regions
          .map(
            (r) =>
              `<button class="chip-btn ${regionFilter === r.id ? 'active' : ''}" data-region="${r.id}">${esc(r.label)}</button>`
          )
          .join('')}
      </div>
    </div>

    <div class="card">
      <div class="section-title" style="margin-bottom:8px;">📐 ${esc(L.customSizeTitle)}</div>
      <div class="cta-row-2" style="margin-top:0;">
        <div>
          <div style="font-size:11px;color:var(--muted);margin-bottom:3px;">${esc(L.widthMmLbl)}</div>
          <input class="text-input" type="number" id="input-custom-w" min="15" max="120" value="${state.customWidthMm}" />
        </div>
        <div>
          <div style="font-size:11px;color:var(--muted);margin-bottom:3px;">${esc(L.heightMmLbl)}</div>
          <input class="text-input" type="number" id="input-custom-h" min="15" max="150" value="${state.customHeightMm}" />
        </div>
      </div>
      <button class="cta-sec" id="btn-apply-custom" style="width:100%;margin-top:9px;">${esc(L.applyCustom)}</button>
    </div>

    <div class="spec-list">
      ${filtered
        .map(
          (s) => `
        <button class="spec-row ${state.selectedSpecId === s.id ? 'active' : ''}" data-spec-id="${esc(s.id)}">
          <div style="min-width:0;">
            <div style="font-size:14px;font-weight:700;"><span class="country-pill">${esc(countryCodeTag(s))}</span> ${esc(specName(s, state.lang))}</div>
            <div style="font-size:12px;color:var(--muted);margin-top:2px;">${esc(specTag(s, state.lang))}</div>
          </div>
          <span style="font-size:12px;font-weight:700;color:var(--accent);flex-shrink:0;">
            ${s.widthPx}×${s.heightPx}
          </span>
        </button>
      `
        )
        .join('')}
    </div>
  `;
}

function renderPrintTab(): string {
  const L = t(state.lang);
  const spec = resolveSpec(state.selectedSpecId, state.customWidthMm, state.customHeightMm);
  const paper = PAPER_FORMATS.find((p) => p.id === state.paperId) || PAPER_FORMATS[0];
  const grid = computeSheetGrid(paper, spec, state.printGapMm);

  return `
    <div class="card">
      <h2 style="margin:0 0 4px;font-size:17px;">${esc(L.printTitle)}</h2>
      <p style="margin:0;color:var(--muted);font-size:12.5px;">${esc(L.printSub)}</p>
    </div>

    <div class="sheet-preview-box">
      <canvas id="sheet-preview"></canvas>
      <div class="score-pill" style="margin-top:10px;">
        ${esc(L.sheetSummary(grid.total, grid.cols, grid.rows, paper.widthMm, paper.heightMm))}
      </div>
    </div>

    <div class="card">
      <div class="section-title" style="margin-bottom:8px;">${esc(L.paperSizeLbl)}</div>
      <div class="paper-grid">
        ${PAPER_FORMATS.map(
          (p) => `
          <button class="paper-btn ${state.paperId === p.id ? 'active' : ''}" data-paper="${p.id}">
            <div style="font-size:13px;font-weight:700;">${esc(p.id.toUpperCase().replace('_', '-'))}</div>
            <div style="font-size:11px;color:var(--muted);margin-top:2px;">${esc(paperHint(p, state.lang))}</div>
          </button>
        `
        ).join('')}
      </div>

      <div class="slider-item" style="margin:8px 0;">
        <label><span>${esc(L.gapLbl)}</span><strong>${state.printGapMm.toFixed(1)} mm</strong></label>
        <input type="range" id="slider-print-gap" min="0" max="6" step="0.5" value="${state.printGapMm}" />
      </div>

      <label style="display:flex;align-items:center;gap:8px;font-size:13px;margin:8px 0 12px;">
        <input type="checkbox" id="chk-cut-marks" ${state.showCutMarks ? 'checked' : ''} />
        <span>${esc(L.cutMarksLbl)}</span>
      </label>

      <button class="cta-primary" id="btn-export-sheet">🖨️ ${esc(L.exportSheetBtn)}</button>
    </div>
  `;
}

function renderVaultTab(): string {
  const L = t(state.lang);
  return `
    <div class="card">
      <div class="section-hdr">
        <div>
          <h2 style="margin:0 0 3px;font-size:17px;">${esc(L.vaultTitle)}</h2>
          <p style="margin:0;color:var(--muted);font-size:12px;">${esc(L.vaultSub)}</p>
        </div>
        <button class="mini-pill on" id="btn-vault-save">+ ${esc(L.saveProfileBtn)}</button>
      </div>
      ${
        state.savedProfiles.length === 0
          ? `<p style="margin:8px 0 2px;color:var(--muted);font-size:13px;">${esc(L.vaultEmpty)}</p>`
          : state.savedProfiles
              .map((p) => {
                const sp = resolveSpec(p.specId);
                return `
                  <div class="profile-card">
                    <img class="profile-thumb" src="${esc(p.thumbnailDataUrl)}" alt="" />
                    <div style="flex:1;min-width:0;">
                      <div style="font-size:13.5px;font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(p.label)}</div>
                      <div style="font-size:11.5px;color:var(--muted);">${esc(sp.flag)} ${esc(specName(sp, state.lang))}</div>
                    </div>
                    <button class="mini-pill on" data-load-profile="${esc(p.id)}">${esc(L.loadProfile)}</button>
                    <button class="mini-pill" data-del-profile="${esc(p.id)}">${esc(L.deleteBtn)}</button>
                  </div>
                `;
              })
              .join('')
      }
    </div>

    <div class="card">
      <h3 style="margin:0 0 4px;font-size:15px;">🗜️ ${esc(L.kbToolTitle)}</h3>
      <p style="margin:0 0 10px;color:var(--muted);font-size:12px;">${esc(L.kbToolSub)}</p>
      <div class="filter-row" style="margin-top:0;">
        ${[240, 100, 50]
          .map(
            (kb) =>
              `<button class="chip-btn ${state.targetKb === kb ? 'active' : ''}" data-kb="${kb}"><=${kb} KB</button>`
          )
          .join('')}
      </div>
      <button class="cta-primary" id="btn-run-kb-compress">${esc(L.kbRunBtn)} (<=${state.targetKb} KB)</button>
    </div>

    <div class="card">
      <div style="font-size:12.5px;font-weight:700;margin-bottom:4px;">LuckStone Interactive · PassSnap v1.0.0</div>
      <p style="margin:0;color:var(--muted);font-size:12px;">${esc(L.privacyBanner)}</p>
      <p style="margin:6px 0 0;color:var(--muted);font-size:11.5px;">${esc(L.legalNote)}</p>
    </div>
  `;
}

function bindEvents(): void {
  document.getElementById('btn-lang')?.addEventListener('click', () => {
    state.lang = nextLang(state.lang);
    persist();
    render();
    if (modalKind === 'pro') openProModal(modalReason);
    if (modalKind === 'save_profile') openSaveProfileModal();
  });

  document.getElementById('btn-pro')?.addEventListener('click', () => openProModal());

  for (const tb of ['studio', 'specs', 'print', 'vault'] as Tab[]) {
    document.getElementById(`tab-${tb}`)?.addEventListener('click', () => {
      activeTab = tb;
      render();
    });
  }

  // Studio events
  document.getElementById('btn-open-specs')?.addEventListener('click', () => {
    activeTab = 'specs';
    render();
  });

  document.getElementById('btn-pick-photo')?.addEventListener('click', () => {
    document.getElementById('file-gallery')?.click();
  });
  document.getElementById('btn-take-photo')?.addEventListener('click', () => {
    document.getElementById('file-camera')?.click();
  });
  document.getElementById('btn-sample-photo')?.addEventListener('click', () => {
    void loadPortraitSource(createSamplePortraitDataUrl(), SAMPLE_PORTRAIT_FACE, true);
  });

  for (const inpId of ['file-gallery', 'file-camera']) {
    document.getElementById(inpId)?.addEventListener('change', async (e) => {
      const f = (e.target as HTMLInputElement).files?.[0];
      if (!f) return;
      const dataUrl = await normalizeImageFile(f);
      await loadPortraitSource(dataUrl, null, true);
    });
  }

  const stageWrap = document.getElementById('studio-canvas-wrap');
  if (stageWrap) attachPreviewDrag(stageWrap);

  document.getElementById('btn-auto-fit')?.addEventListener('click', () => {
    applyAutoFit();
    render();
  });
  document.getElementById('btn-toggle-guides')?.addEventListener('click', () => {
    showGuides = !showGuides;
    render();
  });

  document.querySelectorAll<HTMLElement>('[data-backdrop]').forEach((el) => {
    el.addEventListener('click', () => {
      const bid = el.dataset.backdrop as BackdropId;
      const opt = BACKDROPS.find((b) => b.id === bid);
      if (opt?.proRequired && !state.isPro) {
        openProModal(t(state.lang).proGateFeature);
        return;
      }
      state.backdropId = bid;
      persist();
      render();
    });
  });

  document.getElementById('input-custom-hex')?.addEventListener('input', (e) => {
    state.customHex = (e.target as HTMLInputElement).value;
    persist();
    drawActiveCanvasPreviews();
  });

  const bindRange = (id: string, onChange: (val: number) => void, triggerCutout = false) => {
    document.getElementById(id)?.addEventListener('input', (e) => {
      const val = Number((e.target as HTMLInputElement).value);
      onChange(val);
      const lblStrong = (e.target as HTMLElement).parentElement?.querySelector('strong');
      if (lblStrong) {
        if (id === 'slider-zoom') lblStrong.textContent = `${Math.round(val * 100)}%`;
        else if (id === 'slider-feather') lblStrong.textContent = `${val} px`;
        else if (id === 'slider-brightness' || id === 'slider-contrast')
          lblStrong.textContent = `${val > 0 ? '+' : ''}${val}%`;
        else lblStrong.textContent = String(val);
      }
      if (triggerCutout && cutoutEngine === 'canvas') {
        if (segDebounceTimer) window.clearTimeout(segDebounceTimer);
        segDebounceTimer = window.setTimeout(() => {
          recomputeCanvasCutout();
          drawActiveCanvasPreviews();
          renderComplianceOnly();
        }, 40);
      } else {
        drawActiveCanvasPreviews();
        renderComplianceOnly();
      }
      persist();
    });
  };

  bindRange('slider-zoom', (v) => {
    state.zoom = v;
  });
  bindRange(
    'slider-tolerance',
    (v) => {
      state.tolerance = v;
    },
    true
  );
  bindRange(
    'slider-feather',
    (v) => {
      state.feather = v;
    },
    true
  );
  bindRange('slider-brightness', (v) => {
    state.brightness = v;
  });
  bindRange('slider-contrast', (v) => {
    state.contrast = v;
  });

  document.getElementById('btn-export-single')?.addEventListener('click', async () => {
    const clean = buildCleanPhotoCanvas(false);
    const dataUrl = clean.toDataURL('image/jpeg', 0.94);
    await exportDataUrl(dataUrl, `PassSnap-${state.selectedSpecId}.jpg`);
  });

  const handleKbExport = async (kbLimit: number) => {
    if (!state.isPro) {
      openProModal(t(state.lang).proGateFeature);
      return;
    }
    const clean = buildCleanPhotoCanvas(false);
    const res = encodeJpegUnderKb(clean, kbLimit);
    const actualKb = Math.max(1, Math.round(res.bytes / 1024));
    await exportDataUrl(
      res.dataUrl,
      `PassSnap-${state.selectedSpecId}-${actualKb}kb.jpg`,
      t(state.lang).kbDoneToast(actualKb, res.qualityUsed)
    );
  };

  document.getElementById('btn-export-kb')?.addEventListener('click', () => {
    const spec = resolveSpec(state.selectedSpecId, state.customWidthMm, state.customHeightMm);
    void handleKbExport(spec.maxKb || state.targetKb || 240);
  });

  document.getElementById('btn-save-profile')?.addEventListener('click', openSaveProfileModal);
  document.getElementById('btn-vault-save')?.addEventListener('click', openSaveProfileModal);

  // Specs events
  document.getElementById('input-spec-search')?.addEventListener('input', (e) => {
    specSearch = (e.target as HTMLInputElement).value;
    const focusEnd = specSearch.length;
    render();
    const el = document.getElementById('input-spec-search') as HTMLInputElement | null;
    if (el) {
      el.focus();
      el.setSelectionRange(focusEnd, focusEnd);
    }
  });

  document.querySelectorAll<HTMLElement>('[data-region]').forEach((el) => {
    el.addEventListener('click', () => {
      regionFilter = (el.dataset.region as 'all' | SpecRegion) || 'all';
      render();
    });
  });

  document.getElementById('btn-apply-custom')?.addEventListener('click', () => {
    const w = Number((document.getElementById('input-custom-w') as HTMLInputElement | null)?.value || 35);
    const h = Number((document.getElementById('input-custom-h') as HTMLInputElement | null)?.value || 45);
    state.customWidthMm = clamp(w, 15, 120);
    state.customHeightMm = clamp(h, 15, 150);
    state.selectedSpecId = 'custom_mm';
    applyAutoFit();
    activeTab = 'studio';
    render();
  });

  document.querySelectorAll<HTMLElement>('[data-spec-id]').forEach((el) => {
    el.addEventListener('click', () => {
      const sid = el.dataset.specId!;
      state.selectedSpecId = sid;
      const spec = resolveSpec(sid, state.customWidthMm, state.customHeightMm);
      if (state.isPro || spec.defaultBackdrop === 'white' || spec.defaultBackdrop === 'original') {
        state.backdropId = spec.defaultBackdrop;
      } else {
        state.backdropId = 'white';
      }
      applyAutoFit();
      activeTab = 'studio';
      render();
    });
  });

  // Print sheet events
  document.querySelectorAll<HTMLElement>('[data-paper]').forEach((el) => {
    el.addEventListener('click', () => {
      state.paperId = el.dataset.paper as PaperId;
      persist();
      render();
    });
  });

  document.getElementById('slider-print-gap')?.addEventListener('input', (e) => {
    state.printGapMm = Number((e.target as HTMLInputElement).value);
    persist();
    render();
  });
  document.getElementById('chk-cut-marks')?.addEventListener('change', (e) => {
    state.showCutMarks = (e.target as HTMLInputElement).checked;
    persist();
    drawActiveCanvasPreviews();
  });

  document.getElementById('btn-export-sheet')?.addEventListener('click', async () => {
    if (!state.isPro) {
      openProModal(t(state.lang).proGateFeature);
      return;
    }
    const spec = resolveSpec(state.selectedSpecId, state.customWidthMm, state.customHeightMm);
    const paper = PAPER_FORMATS.find((p) => p.id === state.paperId) || PAPER_FORMATS[0];
    const clean = buildCleanPhotoCanvas(false);
    const { canvas } = renderPrintSheetCanvas(clean, paper, spec, state.printGapMm, state.showCutMarks);
    const dataUrl = canvas.toDataURL('image/jpeg', 0.95);
    await exportDataUrl(dataUrl, `PassSnap-${paper.id}-${spec.id}-300dpi.jpg`);
  });

  // Vault events
  document.querySelectorAll<HTMLElement>('[data-load-profile]').forEach((el) => {
    el.addEventListener('click', async () => {
      const pid = el.dataset.loadProfile!;
      const prof = state.savedProfiles.find((p) => p.id === pid);
      if (!prof) return;
      state.selectedSpecId = prof.specId;
      state.backdropId = state.isPro || prof.backdropId === 'white' || prof.backdropId === 'original' ? prof.backdropId : 'white';
      state.customHex = prof.customHex;
      state.zoom = prof.zoom;
      state.offsetX = prof.offsetX;
      state.offsetY = prof.offsetY;
      state.rotationDeg = prof.rotationDeg;
      state.tolerance = prof.tolerance;
      state.feather = prof.feather;
      state.brightness = prof.brightness;
      state.contrast = prof.contrast;
      persist();
      await loadPortraitSource(prof.sourceDataUrl, prof.faceBox, false);
      activeTab = 'studio';
      render();
    });
  });

  document.querySelectorAll<HTMLElement>('[data-del-profile]').forEach((el) => {
    el.addEventListener('click', () => {
      const pid = el.dataset.delProfile!;
      state.savedProfiles = state.savedProfiles.filter((p) => p.id !== pid);
      persist();
      render();
    });
  });

  document.querySelectorAll<HTMLElement>('[data-kb]').forEach((el) => {
    el.addEventListener('click', () => {
      state.targetKb = Number(el.dataset.kb || 240);
      persist();
      render();
    });
  });

  document.getElementById('btn-run-kb-compress')?.addEventListener('click', () => {
    void handleKbExport(state.targetKb || 240);
  });
}

function render(): void {
  const L = t(state.lang);
  const body =
    activeTab === 'studio'
      ? renderStudioTab()
      : activeTab === 'specs'
        ? renderSpecsTab()
        : activeTab === 'print'
          ? renderPrintTab()
          : renderVaultTab();

  appEl.innerHTML = `
    <div class="app-shell">
      <header class="topbar">
        <div class="brand-wrap">
          <div class="brand-badge">ID</div>
          <div style="min-width:0;">
            <div class="brand-title">${esc(L.brand)}</div>
            <div class="brand-sub">${esc(L.tagline)}</div>
          </div>
        </div>
        <div class="topbar-actions">
          <button class="pill-btn" id="btn-lang">🌐 ${esc(L.langShort)}</button>
          <button class="pill-btn pill-pro ${state.isPro ? 'active' : ''}" id="btn-pro">${esc(state.isPro ? L.proPillActive : L.proPillFree)}</button>
        </div>
      </header>
      <main>${body}</main>
    </div>
    <nav class="tabbar">
      <div class="tabbar-inner">
        <button class="tab-btn ${activeTab === 'studio' ? 'active' : ''}" id="tab-studio">
          <span class="tab-ico">🪪</span><span>${esc(L.tabStudio)}</span>
        </button>
        <button class="tab-btn ${activeTab === 'specs' ? 'active' : ''}" id="tab-specs">
          <span class="tab-ico">🌍</span><span>${esc(L.tabSpecs)}</span>
        </button>
        <button class="tab-btn ${activeTab === 'print' ? 'active' : ''}" id="tab-print">
          <span class="tab-ico">🖨️</span><span>${esc(L.tabPrint)}</span>
        </button>
        <button class="tab-btn ${activeTab === 'vault' ? 'active' : ''}" id="tab-vault">
          <span class="tab-ico">🗂️</span><span>${esc(L.tabVault)}</span>
        </button>
      </div>
    </nav>
  `;

  drawActiveCanvasPreviews();
  bindEvents();
}

async function boot(): Promise<void> {
  state = await loadAppState();

  try {
    await StatusBar.setStyle({ style: Style.Dark });
  } catch {
    // Ignore outside iOS
  }

  const product = await fetchProProduct();
  if (product.displayPrice) proPriceDisplay = product.displayPrice;
  const entitled = await checkProEntitlement();
  if (entitled && !state.isPro) {
    state.isPro = true;
    persist();
  }
  listenEntitlementUpdates((hasPro) => {
    if (state.isPro !== hasPro) {
      state.isPro = hasPro;
      persist();
      render();
    }
  });

  // Load studio demo portrait cleanly on startup so preview is immediately interactive
  await loadPortraitSource(createSamplePortraitDataUrl(), SAMPLE_PORTRAIT_FACE, true);

  if (import.meta.env.VITE_QA_BUILD === '1' && typeof window !== 'undefined') {
    const p = new URLSearchParams(window.location.search);
    const shot = p.get('shot');
    const tab = p.get('tab') as Tab | null;
    if (tab && (['studio', 'specs', 'print', 'vault'] as Tab[]).includes(tab)) {
      activeTab = tab;
    }
    if (shot === 'cutout') {
      state.backdropId = 'passport_blue';
      activeTab = 'studio';
    } else if (shot === 'print') {
      state.selectedSpecId = 'jp_passport';
      state.backdropId = 'white';
      applyAutoFit();
      activeTab = 'print';
    } else if (shot === 'specs') {
      activeTab = 'specs';
    } else if (shot === 'vault') {
      const clean = buildCleanPhotoCanvas(false);
      state.savedProfiles = [
        {
          id: 'demo_1',
          label: 'Alex · US & Japan',
          specId: 'us_passport',
          backdropId: 'white',
          customHex: '#FFFFFF',
          thumbnailDataUrl: clean.toDataURL('image/jpeg', 0.85),
          sourceDataUrl: rawPortraitDataUrl,
          faceBox: SAMPLE_PORTRAIT_FACE,
          zoom: state.zoom,
          offsetX: state.offsetX,
          offsetY: state.offsetY,
          rotationDeg: 0,
          tolerance: state.tolerance,
          feather: state.feather,
          brightness: state.brightness,
          contrast: state.contrast,
          updatedAtIso: new Date().toISOString()
        }
      ];
      activeTab = 'vault';
    } else if (shot === 'pro') {
      render();
      openProModal();
      return;
    }
  }

  render();

  try {
    void CapApp.addListener('appStateChange', ({ isActive }) => {
      if (isActive) {
        void checkProEntitlement().then((ok) => {
          if (ok !== state.isPro) {
            state.isPro = ok;
            persist();
            render();
          }
        });
      }
    });
  } catch {
    // Ignore outside iOS
  }
}

void boot();
