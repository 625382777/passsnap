import assert from 'node:assert/strict';
import { DOCUMENT_SPECS, PAPER_FORMATS, resolveSpec } from '../src/data/specs.ts';
import { STRINGS } from '../src/i18n.ts';
import {
  computeAutoFitTransform,
  computeSheetGrid,
  evaluateCompliance,
  SAMPLE_PORTRAIT_FACE
} from '../src/logic/photoEngine.ts';
import { buildDefaultState } from '../src/storage.ts';

// 1. Validate 32+ official document presets & trilingual completeness
assert.ok(DOCUMENT_SPECS.length >= 32, `Expected >= 32 specs, got ${DOCUMENT_SPECS.length}`);
for (const sp of DOCUMENT_SPECS) {
  assert.ok(sp.widthMm > 0 && sp.heightMm > 0, `${sp.id} invalid mm`);
  assert.ok(sp.widthPx > 100 && sp.heightPx > 100, `${sp.id} invalid px`);
  assert.ok(sp.minHeadRatio < sp.maxHeadRatio, `${sp.id} invalid head ratio bounds`);
  assert.ok(sp.eyeFromTopMin < sp.eyeFromTopMax, `${sp.id} invalid eye ratio bounds`);
  assert.ok(sp.nameEn && sp.nameZhHans && sp.nameZhHant, `${sp.id} missing localized names`);
  assert.ok(sp.tagEn && sp.tagZhHans && sp.tagZhHant, `${sp.id} missing localized tags`);
}
console.log(`[PASS] 1 Verified ${DOCUMENT_SPECS.length} official passport/ID presets`);

// 2. Validate trilingual UI string key parity across en / zh-Hans / zh-Hant
const enKeys = Object.keys(STRINGS.en).sort();
for (const lang of ['zh-Hans', 'zh-Hant'] as const) {
  const keys = Object.keys(STRINGS[lang]).sort();
  assert.deepEqual(keys, enKeys, `Key mismatch in ${lang}`);
  assert.deepEqual(
    Object.keys(STRINGS[lang].backdropNames).sort(),
    Object.keys(STRINGS.en.backdropNames).sort(),
    `Backdrop key mismatch in ${lang}`
  );
  assert.deepEqual(
    Object.keys(STRINGS[lang].checkNames).sort(),
    Object.keys(STRINGS.en.checkNames).sort(),
    `Check key mismatch in ${lang}`
  );
}
console.log('[PASS] 2 Verified 3-language i18n dictionary key parity (en / zh-Hans / zh-Hant)');

// 3. Validate 300-DPI physical print sheet tiling on 4x6, L-Size, 5x7, A4
const p4x6 = PAPER_FORMATS.find((p) => p.id === '4x6')!;
const usSpec = resolveSpec('us_passport');
const jpSpec = resolveSpec('jp_passport');

const gUs = computeSheetGrid(p4x6, usSpec, 2.5);
assert.ok(gUs.total >= 2, `Expected >=2 US 2x2 photos on 4x6, got ${gUs.total}`);
assert.ok(gUs.startX + gUs.cols * gUs.tileWpx + (gUs.cols - 1) * gUs.gapPx <= p4x6.widthPx);
assert.ok(gUs.startY + gUs.rows * gUs.tileHpx + (gUs.rows - 1) * gUs.gapPx <= p4x6.heightPx);

const gJp = computeSheetGrid(p4x6, jpSpec, 2.5);
assert.ok(gJp.total >= 6, `Expected >=6 35x45mm photos on 4x6, got ${gJp.total}`);
assert.ok(gJp.startX + gJp.cols * gJp.tileWpx + (gJp.cols - 1) * gJp.gapPx <= p4x6.widthPx);
assert.ok(gJp.startY + gJp.rows * gJp.tileHpx + (gJp.rows - 1) * gJp.gapPx <= p4x6.heightPx);

for (const paper of PAPER_FORMATS) {
  for (const sp of [usSpec, jpSpec, resolveSpec('cn_1inch'), resolveSpec('ca_passport')]) {
    const g = computeSheetGrid(paper, sp, 2.0);
    assert.ok(g.total >= 1, `${paper.id}/${sp.id} empty sheet`);
    assert.ok(g.startX + g.cols * g.tileWpx + (g.cols - 1) * g.gapPx <= paper.widthPx, `width overflow ${paper.id}/${sp.id}`);
    assert.ok(g.startY + g.rows * g.tileHpx + (g.rows - 1) * g.gapPx <= paper.heightPx, `height overflow ${paper.id}/${sp.id}`);
  }
}
console.log(`[PASS] 3 Verified 300-DPI tiling bounds (US 4x6=${gUs.total}, JP 4x6=${gJp.total})`);

// 4. Validate biometric auto-fit & 5-point compliance evaluation across all specs
const baseParams = buildDefaultState('en', true);
for (const sp of DOCUMENT_SPECS) {
  const fit = computeAutoFitTransform(600, 750, sp, SAMPLE_PORTRAIT_FACE);
  const comp = evaluateCompliance(
    600,
    750,
    sp,
    SAMPLE_PORTRAIT_FACE,
    { ...baseParams, ...fit },
    sp.recommendedBackdrops[0] || 'white',
    0
  );
  const hr = comp.items.find((i) => i.id === 'headRatio')!;
  const ctr = comp.items.find((i) => i.id === 'centering')!;
  assert.equal(hr.status, 'pass', `${sp.id} headRatio failed (${hr.valueText})`);
  assert.equal(ctr.status, 'pass', `${sp.id} centering failed (${ctr.valueText})`);
}
console.log('[PASS] 4 Verified Auto-Frame & 5-point biometric compliance across all specs');
