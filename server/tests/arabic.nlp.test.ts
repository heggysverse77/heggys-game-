import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeArabicText,
  calculateSimilarity,
  isSemanticDuplicate,
  getConceptKey,
  findConceptCollisions,
  NLP_CONFIG,
} from '../src/utils/arabic.nlp.js';

const DUPLICATES: Array<[string, string]> = [
  // Alef / hamza / taa marbuta / yaa
  ['إيطاليا', 'ايطاليا'],
  ['ألمانيا', 'المانيا'],
  ['أحمد', 'احمد'],
  ['قهوة', 'قهوه'],
  ['شاي أخضر', 'شاي اخضر'],
  ['مسؤول', 'مسئول'],
  ['کیک', 'كيك'],
  // Definite article
  ['بيتزا', 'البيتزا'],
  ['شاورما', 'الشاورما'],
  ['مانجو', 'المانجو'],
  ['الجيتار', 'جيتار'],
  ['ال جيتار', 'جيتار'],
  ['ال-جيتار', 'جيتار'],
  // Elongation / diacritics / invisible chars / ligatures
  ['شاورمااااا', 'شاورما'],
  ['بورشششش', 'بورش'],
  ['لَيْمُون', 'ليمون'],
  ['ﻻتيه', 'لاتيه'],
  ['كش‌ري', 'كشري'],
  // Colloquial spellings
  ['ليمون نعناع', 'لمون نعناع'],
  ['سوشي سلمون', 'سوشي سالمون'],
  ['نعناع ليمون', 'ليمون نعناع'],
  // English / Franco articles & typos
  ['guiter', 'the guiter'],
  ['guitar', 'the guitar'],
  ['guiter', 'the guitar'],
  ['guitar', 'a guitar'],
  ['apple', 'an apple'],
  ['el guitar', 'guitar'],
  ['lions', 'lion'],
  // Cross-lingual
  ['الجيتار', 'guitar'],
  ['جيتار', 'the guiter'],
  ['ال جيتار', 'the guitar'],
  ['احمر', 'red'],
  ['اسد', 'lion'],
  ['الاهلي', 'al ahly'],
  ['باتمان', 'the batman'],
  ['المريخ', 'mars'],
  ['المانيا', 'germany'],
  ['قطة', 'cat'],
  ['كرة قدم', 'football'],
  ['كنتاكي', 'kfc'],
  ['محمد صلاح', 'mo salah'],
  // Franco-Arabic & transliteration
  ['7elw', 'حلو'],
  ['3asal', 'عسل'],
  ['pubg', 'ببجي'],
  ['دبي', 'dubai'],
  ['shawerma', 'شاورمة'],
  // Numbers
  ['5', '٥'],
  ['خمسة', '5'],
  ['three', '3'],
  // Filler words
  ['بيحب القهوة جدا', 'قهوة'],
  ['ايس كريم', 'ايسكريم'],
  ['spider man', 'spiderman'],
  // Emoji
  ['😂😂', '😂😂'],
];

const DISTINCT: Array<[string, string]> = [
  // Repo's original negative cases
  ['شاورما لحمة', 'شاورما دجاج'],
  ['مانجو', 'فراولة'],
  ['إيطاليا', 'إسبانيا'],
  ['قهوة تركي', 'قهوة اسبريسو'],
  // Different dictionary concepts that look alike
  ['اسد', 'اسود'],
  ['احمر', 'احمد'],
  ['كلب', 'قلب'],
  ['نمر', 'تمر'],
  ['red', 'read'],
  ['cat', 'car'],
  // Same first name, different person
  ['محمد منير', 'محمد فؤاد'],
  ['احمد حلمي', 'احمد عز'],
  ['عمرو دياب', 'عمرو مصطفى'],
  ['تامر حسني', 'تامر عاشور'],
  ['محمد صلاح', 'محمد النني'],
  ['رونالدو', 'رونالدينيو'],
  ['محمود', 'محمد'],
  // Surahs
  ['النمل', 'النحل'],
  ['الفاتحة', 'الفتح'],
  // Substrings / qualifiers / versions
  ['كيا', 'كيان'],
  ['gta', 'gta 5'],
  ['gta 5', 'gta 4'],
  ['فيفا', 'فيفا 24'],
  ['ازرق', 'ازرق فاتح'],
  ['الملك', 'الملك فهد'],
  ['1000', '100'],
  ['2000', '200'],
  // Negation / opposite sentences
  ['مش بيحب الكورة', 'بيحب الكورة'],
  ['بيحب القطط', 'بيكره القطط'],
  ['بينام كتير', 'بياكل كتير'],
  // Words that the old article stripping destroyed
  ['الله', 'له'],
  ['بالون', 'ون'],
  ['اليسا', 'يسا'],
  // Different emoji
  ['😂', '😭'],
];

for (const [a, b] of DUPLICATES) {
  test(`duplicate: "${a}" ~ "${b}"`, () => {
    const sim = calculateSimilarity(a, b);
    assert.ok(
      sim >= NLP_CONFIG.DUPLICATE_THRESHOLD,
      `expected duplicate, got ${sim} (norm: "${normalizeArabicText(a)}" / "${normalizeArabicText(b)}")`
    );
    // Symmetric
    assert.equal(isSemanticDuplicate(b, a), true);
  });
}

for (const [a, b] of DISTINCT) {
  test(`distinct: "${a}" ≠ "${b}"`, () => {
    const sim = calculateSimilarity(a, b);
    assert.ok(
      sim < NLP_CONFIG.DUPLICATE_THRESHOLD,
      `expected distinct, got ${sim} (norm: "${normalizeArabicText(a)}" / "${normalizeArabicText(b)}")`
    );
    assert.equal(isSemanticDuplicate(b, a), false);
  });
}

test('timeout placeholders are not duplicates of each other', () => {
  assert.equal(isSemanticDuplicate('لا توجد إجابة 1', 'لا توجد إجابة 2'), false);
});

test('normalization keeps digits and protected words', () => {
  assert.equal(normalizeArabicText('1000'), '1000');
  assert.equal(normalizeArabicText('الله'), 'الله');
  assert.equal(normalizeArabicText('بالون'), 'بالون');
  assert.equal(normalizeArabicText('لاااا'), 'لا');
  assert.equal(normalizeArabicText('أحمد'), 'احمد');
});

test('emoji-only answers normalize to something non-empty', () => {
  assert.ok(normalizeArabicText('😂😂').length > 0);
});

test('dictionary entries resolve after normalization', () => {
  assert.equal(getConceptKey('المريخ'), 'MARS');
  assert.equal(getConceptKey('البرازيل'), 'BRAZIL');
  assert.equal(getConceptKey('الولايات المتحدة'), 'USA');
  assert.equal(getConceptKey('kfc'), 'FRIED_CHICKEN');
});

test('no dictionary phrase maps to two different concepts after normalization', () => {
  assert.deepEqual(findConceptCollisions(), []);
});

test('long inputs are handled quickly', () => {
  const big = 'ا'.repeat(2000) + ' ' + 'ب'.repeat(2000);
  const start = Date.now();
  calculateSimilarity(big, big + 'x');
  assert.ok(Date.now() - start < 500);
});
