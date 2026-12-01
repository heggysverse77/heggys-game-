/**
 * Arabic NLP Processing Layer for 'اعرف صاحبك وعلّم عليه'
 * Provides text normalization, diacritics stripping, character deduplication,
 * light Arabic stemming, N-gram subword vector similarity (FastText/Word2Vec style),
 * Jaro-Winkler string similarity, and bilingual concept matching.
 */

/**
 * Tunable thresholds for duplicate detection, kept in one place.
 */
export const NLP_CONFIG = {
  /** Score at or above which two answers count as the same answer. */
  DUPLICATE_THRESHOLD: 0.85,
  /** Max answer length (characters) accepted by the server. */
  MAX_ANSWER_LENGTH: 60,
} as const;

// Arabic diacritics: Quranic marks, harakat/tanween/shadda/sukun + extended marks,
// superscript alef, Quranic annotation signs, and tatweel.
const TASHKEEL_REGEX = /[ؐ-ًؚ-ٰٟۖ-ۭـ]/g;

// Tatweel (Kashida)
const TATWEEL_REGEX = /ـ/g;

// Invisible formatting characters (ZWSP, ZWNJ, ZWJ, LRM/RLM, bidi embeddings/isolates, BOM)
const INVISIBLE_REGEX = /[​-‏‪-‮⁦-⁩﻿­]/g;

// Punctuation and non-alphanumeric except spaces
const PUNCTUATION_REGEX = /[^\p{L}\p{N}\s]/gu;

const ARABIC_LETTER = /[؀-ۿ]/;

/**
 * Strips Arabic Tashkeel (diacritics: Fatha, Damma, Kasra, Tanween, Shadda, Sukun, Quranic marks)
 */
export const removeTashkeel = (text: string): string => {
  return text.replace(TASHKEEL_REGEX, '');
};

/**
 * Strips Tatweel/Kashida (ـ)
 */
export const removeTatweel = (text: string): string => {
  return text.replace(TATWEEL_REGEX, '');
};

/**
 * Normalizes different forms of Alef (أ, إ, آ, ٱ) to a standard bare Alef (ا)
 */
export const normalizeAlef = (text: string): string => {
  return text.replace(/[إأآٱ]/g, 'ا');
};

/**
 * Normalizes Taa Marbouta (ة) to Haa (ه)
 */
export const normalizeTaaMarbouta = (text: string): string => {
  return text.replace(/ة/g, 'ه');
};

/**
 * Normalizes Alef Maqsoura (ى) and Persian Yeh (ی) to Yaa (ي)
 */
export const normalizeYaa = (text: string): string => {
  return text.replace(/[ىی]/g, 'ي');
};

/**
 * Normalizes hamza seats and Persian/Urdu letter variants:
 * ؤ / ئ -> ء (مسؤول == مسئول), ک -> ك, ڤ -> ف, گ -> ج, پ -> ب, چ -> ج
 */
export const normalizeLetterVariants = (text: string): string => {
  return text
    .replace(/[ؤئ]/g, 'ء')
    .replace(/ک/g, 'ك')
    .replace(/ڤ/g, 'ف')
    .replace(/[گچ]/g, 'ج')
    .replace(/پ/g, 'ب');
};

/**
 * Converts Arabic-Indic (٠-٩) and Extended Arabic-Indic (۰-۹) digits to ASCII digits
 */
export const normalizeDigits = (text: string): string => {
  return text
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0));
};

/**
 * Collapses elongated letters.
 * Arabic letters repeated 3+ times collapse to ONE ("لاااا" -> "لا", "هههه" -> "ه"),
 * Latin letters repeated 3+ times collapse to TWO ("coooool" -> "cool").
 * Digits are never collapsed ("1000" stays "1000").
 */
export const collapseRepeatedChars = (text: string): string => {
  return text.replace(/(\p{L})\1{2,}/gu, (_m, ch: string) =>
    ARABIC_LETTER.test(ch) ? ch : ch + ch
  );
};

// English, Franco, and Arabic standalone article words to strip when comparing answers
const ARTICLE_WORDS = new Set(['the', 'a', 'an', 'el', 'al', 'ال']);

// Words that start with "ال"/"وال"/"بال"... but where those letters are part of the word itself.
// (Stored in normalized form.)
const ARTICLE_PROTECTED_WORDS = new Set([
  'الله', 'اللهم', 'اليسا', 'الهام', 'الين', 'اليكس', 'الما', 'الفا', 'البوم', 'الماس',
  'بالون', 'بالونه', 'والدي', 'والده', 'والدتي', 'فالنتينو', 'فالنسيا', 'كالامارى', 'كالاماري',
  'بالي', 'والي', 'لليان',
]);

/**
 * Strips Arabic definite article (ال) when what remains is still a real word (>= 3 letters),
 * e.g. البيتزا -> بيتزا, but keeps words like الله / اليسا / بالون intact.
 * Also strips standalone 'ال' and English/Franco articles (the, a, an, el, al) in multi-word answers.
 */
export const removeDefiniteArticle = (text: string): string => {
  const words = text.split(' ').filter(Boolean);
  if (words.length === 0) return '';

  let processed = words.map((word) => {
    if (ARTICLE_PROTECTED_WORDS.has(word)) return word;
    for (const pre of ['وال', 'فال', 'بال', 'كال']) {
      if (word.startsWith(pre) && word.length - pre.length >= 3) return word.slice(pre.length);
    }
    if (word.startsWith('ال') && word.length - 2 >= 3) return word.slice(2);
    if (word.startsWith('لل') && word.length - 2 >= 3) return word.slice(2);
    return word;
  });

  if (processed.length > 1) {
    const withoutArticles = processed.filter((w) => !ARTICLE_WORDS.has(w.toLowerCase()));
    if (withoutArticles.length > 0) {
      processed = withoutArticles;
    }
  }

  return processed.join(' ');
};

// Spelled-out numbers (normalized form) -> digits, so "خمسه" / "five" / "5" / "٥" all match.
const NUMBER_WORDS: Record<string, string> = {
  'صفر': '0', 'zero': '0',
  'واحد': '1', 'one': '1',
  'اتنين': '2', 'اثنين': '2', 'اثنان': '2', 'two': '2',
  'تلاته': '3', 'ثلاثه': '3', 'three': '3',
  'اربعه': '4', 'four': '4',
  'خمسه': '5', 'five': '5',
  'سته': '6', 'six': '6',
  'سبعه': '7', 'seven': '7',
  'تمانيه': '8', 'ثمانيه': '8', 'eight': '8',
  'تسعه': '9', 'nine': '9',
  'عشره': '10', 'ten': '10',
};

/**
 * Light Arabic stemmer for removing common prefixes and suffixes (single word).
 */
export const stemArabicWord = (word: string): string => {
  if (word.length <= 3 || !ARABIC_LETTER.test(word) || ARTICLE_PROTECTED_WORDS.has(word)) return word;
  let s = word;

  // Suffixes
  const suffixes = ['ات', 'ان', 'ين', 'ون', 'يه', 'ها', 'هم', 'هن', 'كم', 'نا', 'ي', 'ك', 'ه'];
  for (const suf of suffixes) {
    if (s.endsWith(suf) && s.length - suf.length >= 3) {
      s = s.slice(0, -suf.length);
      break;
    }
  }

  // Prefixes (e.g. 'و', 'ف', 'ب', 'ك', 'ل')
  const prefixes = ['وال', 'فال', 'بال', 'كال', 'لل', 'ال', 'و', 'ف', 'ب', 'ك', 'ل'];
  for (const pre of prefixes) {
    if (s.startsWith(pre) && s.length - pre.length >= 3) {
      s = s.slice(pre.length);
      break;
    }
  }

  return s;
};

/**
 * Comprehensive Arabic Text Normalization Pipeline
 * Prepares raw text for clean storage, indexing, and matching comparison.
 * Idempotent: normalizeArabicText(normalizeArabicText(x)) === normalizeArabicText(x)
 * for ordinary answers.
 */
export const normalizeArabicText = (rawText: string): string => {
  if (!rawText) return '';

  // 0. Unicode compatibility form (ligatures like ﻻ -> لا, presentation forms, full-width)
  let normalized = rawText.normalize('NFKC').replace(INVISIBLE_REGEX, '').trim().toLowerCase();

  // 1. Remove Tashkeel & Tatweel
  normalized = removeTashkeel(normalized);
  normalized = removeTatweel(normalized);

  // 2. Normalize letter variations (Alef, Taa Marbouta, Yaa, hamza seats, Persian letters, digits)
  normalized = normalizeAlef(normalized);
  normalized = normalizeTaaMarbouta(normalized);
  normalized = normalizeYaa(normalized);
  normalized = normalizeLetterVariants(normalized);
  normalized = normalizeDigits(normalized);

  // 3. Collapse elongated letters
  normalized = collapseRepeatedChars(normalized);

  // 4. Remove punctuation
  const withoutPunct = normalized.replace(PUNCTUATION_REGEX, ' ').replace(/\s+/g, ' ').trim();

  // Emoji-only / symbol-only answers: keep the symbols themselves as the answer
  if (!withoutPunct) {
    return normalized.replace(/\s+/g, '');
  }

  // 5. Strip definite articles, then map spelled-out numbers to digits
  return removeDefiniteArticle(withoutPunct)
    .split(' ')
    .map((w) => NUMBER_WORDS[w] ?? w)
    .join(' ');
};

/**
 * Computes Levenshtein edit distance between two strings
 */
export const calculateLevenshteinDistance = (a: string, b: string): number => {
  const m = a.length;
  const n = b.length;
  const dp: number[][] = Array.from({ length: m + 1 }, () => Array(n + 1).fill(0));

  for (let i = 0; i <= m; i++) dp[i][0] = i;
  for (let j = 0; j <= n; j++) dp[0][j] = j;

  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      if (a[i - 1] === b[j - 1]) {
        dp[i][j] = dp[i - 1][j - 1];
      } else {
        dp[i][j] = 1 + Math.min(dp[i - 1][j], dp[i][j - 1], dp[i - 1][j - 1]);
      }
    }
  }

  return dp[m][n];
};

/**
 * Jaro-Winkler Similarity (0.0 to 1.0)
 * Highly effective for short string comparisons, typo tolerance, and names.
 */
export const calculateJaroWinklerSimilarity = (s1: string, s2: string): number => {
  if (s1 === s2) return 1.0;
  if (!s1.length || !s2.length) return 0.0;

  const matchWindow = Math.floor(Math.max(s1.length, s2.length) / 2) - 1;
  const s1Matches = new Array(s1.length).fill(false);
  const s2Matches = new Array(s2.length).fill(false);

  let matches = 0;
  let transpositions = 0;

  for (let i = 0; i < s1.length; i++) {
    const start = Math.max(0, i - matchWindow);
    const end = Math.min(i + matchWindow + 1, s2.length);

    for (let j = start; j < end; j++) {
      if (s2Matches[j] || s1[i] !== s2[j]) continue;
      s1Matches[i] = true;
      s2Matches[j] = true;
      matches++;
      break;
    }
  }

  if (matches === 0) return 0.0;

  let k = 0;
  for (let i = 0; i < s1.length; i++) {
    if (!s1Matches[i]) continue;
    while (!s2Matches[k]) k++;
    if (s1[i] !== s2[k]) transpositions++;
    k++;
  }

  const jaro =
    (matches / s1.length +
      matches / s2.length +
      (matches - transpositions / 2) / matches) /
    3;

  // Winkler prefix scaling (max 4 prefix characters)
  let prefix = 0;
  for (let i = 0; i < Math.min(4, Math.min(s1.length, s2.length)); i++) {
    if (s1[i] === s2[i]) prefix++;
    else break;
  }

  return jaro + prefix * 0.1 * (1 - jaro);
};

/**
 * N-gram Character Embedding Similarity (FastText / Subword Word2Vec approximation)
 * Computes cosine-like overlap across 2-grams and 3-grams.
 */
export const calculateNgramCosineSimilarity = (s1: string, s2: string): number => {
  const getGrams = (text: string): Map<string, number> => {
    const map = new Map<string, number>();
    const padded = `_${text}_`;
    for (let n = 2; n <= 3; n++) {
      for (let i = 0; i <= padded.length - n; i++) {
        const gram = padded.slice(i, i + n);
        map.set(gram, (map.get(gram) || 0) + 1);
      }
    }
    return map;
  };

  const g1 = getGrams(s1);
  const g2 = getGrams(s2);

  let dotProduct = 0;
  let mag1 = 0;
  let mag2 = 0;

  g1.forEach((val, key) => {
    mag1 += val * val;
    if (g2.has(key)) {
      dotProduct += val * (g2.get(key) || 0);
    }
  });

  g2.forEach((val) => {
    mag2 += val * val;
  });

  if (mag1 === 0 || mag2 === 0) return 0.0;
  return dotProduct / (Math.sqrt(mag1) * Math.sqrt(mag2));
};

/**
 * Comprehensive Bilingual (Arabic <-> English) Semantic Concept Dictionary
 * Maps common Arabic answers and their English/Franco equivalents to a unified Canonical Concept Key.
 */
export const BILINGUAL_CONCEPTS: Record<string, string> = {
  // Burgers & Fast Food
  'برجر': 'BURGER', 'همبرجر': 'BURGER', 'هَمْبَرْجَرْ': 'BURGER', 'البرجر': 'BURGER', 'الهمبرجر': 'BURGER',
  'بورجر': 'BURGER', 'تشيز برجر': 'BURGER', 'تشيزبرجر': 'BURGER', 'ساندوتش برجر': 'BURGER',
  'burger': 'BURGER', 'hamburger': 'BURGER', 'hamburgers': 'BURGER', 'burgers': 'BURGER',
  'cheeseburger': 'BURGER', 'borger': 'BURGER', 'borgar': 'BURGER', 'hamborger': 'BURGER',

  // Pizza
  'بيتزا': 'PIZZA', 'بتزا': 'PIZZA', 'البيتزا': 'PIZZA', 'pizza': 'PIZZA', 'pizzas': 'PIZZA', 'piza': 'PIZZA',

  // Shawarma
  'شاورما': 'SHAWARMA', 'شاورمه': 'SHAWARMA', 'الشاورما': 'SHAWARMA', 'شورما': 'SHAWARMA',
  'shawarma': 'SHAWARMA', 'shawerma': 'SHAWARMA', 'shwrma': 'SHAWARMA',

  // Other Foods & Drinks
  'سوشي': 'SUSHI', 'sushi': 'SUSHI',
  'كشري': 'KOSHARY', 'الكشري': 'KOSHARY', 'koshary': 'KOSHARY', 'koshari': 'KOSHARY',
  'ملوخية': 'MOLOKHIA', 'ملوخيه': 'MOLOKHIA', 'molokhia': 'MOLOKHIA',
  'فراخ': 'CHICKEN', 'دجاج': 'CHICKEN', 'chicken': 'CHICKEN',
  'فراخ مقلية': 'FRIED_CHICKEN', 'فراخ مقليه': 'FRIED_CHICKEN', 'كنتاكي': 'FRIED_CHICKEN', 'kfc': 'FRIED_CHICKEN', 'بروستد': 'FRIED_CHICKEN', 'fried chicken': 'FRIED_CHICKEN', 'kentucky': 'FRIED_CHICKEN',
  'ليمون': 'LEMON', 'لمون': 'LEMON', 'lemon': 'LEMON',
  'لحمة': 'MEAT', 'لحم': 'MEAT', 'meat': 'MEAT', 'steak': 'MEAT', 'ستيك': 'MEAT',
  'سمك': 'FISH', 'fish': 'FISH',
  'جمبري': 'SHRIMP', 'روبيان': 'SHRIMP', 'shrimp': 'SHRIMP',
  'مكرونة': 'PASTA', 'مكرونه': 'PASTA', 'باستا': 'PASTA', 'pasta': 'PASTA', 'spaghetti': 'PASTA',
  'شاي': 'TEA', 'tea': 'TEA',
  'قهوة': 'COFFEE', 'قهوه': 'COFFEE', 'اسبريسو': 'COFFEE', 'coffee': 'COFFEE', 'espresso': 'COFFEE', 'latte': 'COFFEE', 'كافيه': 'COFFEE',
  'بيبسي': 'PEPSI', 'pepsi': 'PEPSI',
  'كولا': 'COCA_COLA', 'كوكاكولا': 'COCA_COLA', 'cola': 'COCA_COLA', 'coca cola': 'COCA_COLA', 'coke': 'COCA_COLA',
  'ماء': 'WATER', 'مية': 'WATER', 'ميه': 'WATER', 'water': 'WATER',
  'مانجو': 'MANGO', 'مانجه': 'MANGO', 'mango': 'MANGO',
  'فراولة': 'STRAWBERRY', 'فراوله': 'STRAWBERRY', 'strawberry': 'STRAWBERRY',
  'موز': 'BANANA', 'banana': 'BANANA',
  'تفاح': 'APPLE', 'apple': 'APPLE',
  'بطيخ': 'WATERMELON', 'watermelon': 'WATERMELON',
  'عنب': 'GRAPES', 'grapes': 'GRAPES',
  'ايس كريم': 'ICE_CREAM', 'جيلاتي': 'ICE_CREAM', 'ice cream': 'ICE_CREAM', 'icecream': 'ICE_CREAM',
  'شوكولاتة': 'CHOCOLATE', 'شوكولاته': 'CHOCOLATE', 'chocolate': 'CHOCOLATE', 'choclate': 'CHOCOLATE',
  'تشيز كيك': 'CHEESECAKE', 'cheesecake': 'CHEESECAKE',
  'دوناتس': 'DONUTS', 'دونات': 'DONUTS', 'donuts': 'DONUTS', 'donut': 'DONUTS',

  // Musical Instruments
  'جيتار': 'GUITAR', 'الجيتار': 'GUITAR', 'guitar': 'GUITAR', 'guiter': 'GUITAR', 'gitar': 'GUITAR',
  'بيانو': 'PIANO', 'البيانو': 'PIANO', 'piano': 'PIANO',
  'عود': 'OUD', 'العود': 'OUD', 'oud': 'OUD',
  'درامز': 'DRUMS', 'طبلة': 'DRUMS', 'drums': 'DRUMS', 'drum': 'DRUMS',
  'كمان': 'VIOLIN', 'الكمان': 'VIOLIN', 'كمانجة': 'VIOLIN', 'violin': 'VIOLIN',
  'ناي': 'FLUTE', 'فلوت': 'FLUTE', 'flute': 'FLUTE',
  'ساكسفون': 'SAXOPHONE', 'saxophone': 'SAXOPHONE', 'sax': 'SAXOPHONE',
  'قانون': 'QANUN', 'qanun': 'QANUN',

  // Colors
  'احمر': 'RED', 'red': 'RED',
  'ازرق': 'BLUE', 'blue': 'BLUE',
  'اخضر': 'GREEN', 'green': 'GREEN',
  'اصفر': 'YELLOW', 'yellow': 'YELLOW',
  'اسود': 'BLACK', 'black': 'BLACK',
  'ابيض': 'WHITE', 'white': 'WHITE',
  'برتقالي': 'ORANGE', 'orange': 'ORANGE',
  'بنفسجي': 'PURPLE', 'موف': 'PURPLE', 'purple': 'PURPLE', 'violet': 'PURPLE',
  'وردي': 'PINK', 'بينك': 'PINK', 'pink': 'PINK',
  'رمادي': 'GREY', 'رصاصي': 'GREY', 'grey': 'GREY', 'gray': 'GREY',
  'بني': 'BROWN', 'brown': 'BROWN',
  'كحلي': 'NAVY', 'navy': 'NAVY',
  'سماوي': 'CYAN', 'cyan': 'CYAN',

  // Animals
  'اسد': 'LION', 'lion': 'LION',
  'نمر': 'TIGER', 'tiger': 'TIGER',
  'فهد': 'CHEETAH', 'cheetah': 'CHEETAH', 'leopard': 'CHEETAH',
  'كلب': 'DOG', 'dog': 'DOG',
  'قطة': 'CAT', 'قط': 'CAT', 'بسة': 'CAT', 'cat': 'CAT',
  'حصان': 'HORSE', 'خيل': 'HORSE', 'horse': 'HORSE',
  'قرد': 'MONKEY', 'نسناس': 'MONKEY', 'monkey': 'MONKEY',
  'دب': 'BEAR', 'bear': 'BEAR',
  'ذئب': 'WOLF', 'ديب': 'WOLF', 'wolf': 'WOLF',
  'ثعلب': 'FOX', 'fox': 'FOX',
  'فيل': 'ELEPHANT', 'elephant': 'ELEPHANT',
  'زرافة': 'GIRAFFE', 'giraffe': 'GIRAFFE',
  'حمار وحشي': 'ZEBRA', 'zebra': 'ZEBRA',
  'تمساح': 'CROCODILE', 'crocodile': 'CROCODILE',
  'قرش': 'SHARK', 'shark': 'SHARK',
  'دولفين': 'DOLPHIN', 'dolphin': 'DOLPHIN',
  'حوت': 'WHALE', 'whale': 'WHALE',
  'صقر': 'FALCON', 'falcon': 'FALCON', 'hawk': 'FALCON',
  'نسر': 'EAGLE', 'eagle': 'EAGLE',
  'بومة': 'OWL', 'owl': 'OWL',
  'طاووس': 'PEACOCK', 'peacock': 'PEACOCK',
  'بطريق': 'PENGUIN', 'penguin': 'PENGUIN',
  'ارنب': 'RABBIT', 'rabbit': 'RABBIT',
  'سلحفاة': 'TURTLE', 'turtle': 'TURTLE',
  'باندا': 'PANDA', 'panda': 'PANDA',
  'كوالا': 'KOALA', 'koala': 'KOALA',

  // Tech & Brands
  'مرسيدس': 'MERCEDES', 'mercedes': 'MERCEDES', 'benz': 'MERCEDES',
  'بي ام': 'BMW', 'بي ام دبليو': 'BMW', 'bmw': 'BMW',
  'اودي': 'AUDI', 'audi': 'AUDI',
  'بورش': 'PORSCHE', 'porsche': 'PORSCHE',
  'فيراري': 'FERRARI', 'ferrari': 'FERRARI',
  'لمبورجيني': 'LAMBORGHINI', 'lamborghini': 'LAMBORGHINI',
  'تويوتا': 'TOYOTA', 'toyota': 'TOYOTA',
  'هيونداي': 'HYUNDAI', 'hyundai': 'HYUNDAI',
  'كيا': 'KIA', 'kia': 'KIA',
  'هوندا': 'HONDA', 'honda': 'HONDA',
  'نيسان': 'NISSAN', 'nissan': 'NISSAN',
  'تسلا': 'TESLA', 'tesla': 'TESLA',
  'نايكي': 'NIKE', 'نايك': 'NIKE', 'nike': 'NIKE',
  'اديداس': 'ADIDAS', 'adidas': 'ADIDAS',
  'بوما': 'PUMA', 'puma': 'PUMA',
  'زارا': 'ZARA', 'zara': 'ZARA',
  'ابل': 'APPLE_BRAND', 'ايفون': 'IPHONE', 'iphone': 'IPHONE',
  'سامسونج': 'SAMSUNG', 'samsung': 'SAMSUNG',
  'بلايستيشن': 'PLAYSTATION', 'بلايستيشن 5': 'PLAYSTATION', 'playstation': 'PLAYSTATION', 'ps5': 'PLAYSTATION', 'ps4': 'PLAYSTATION',
  'اكس بوكس': 'XBOX', 'xbox': 'XBOX',
  'كمبيوتر': 'COMPUTER', 'pc': 'COMPUTER', 'computer': 'COMPUTER',
  'لابتوب': 'LAPTOP', 'laptop': 'LAPTOP',

  // Pop culture & Superheroes
  'باتمان': 'BATMAN', 'batman': 'BATMAN',
  'سوبرمان': 'SUPERMAN', 'superman': 'SUPERMAN',
  'سبايدرمان': 'SPIDERMAN', 'سبايدر مان': 'SPIDERMAN', 'spiderman': 'SPIDERMAN', 'spider man': 'SPIDERMAN',
  'ايرون مان': 'IRONMAN', 'iron man': 'IRONMAN', 'ironman': 'IRONMAN',
  'هالك': 'HULK', 'hulk': 'HULK',
  'ثور': 'THOR', 'thor': 'THOR',
  'كابتن امريكا': 'CAPTAIN_AMERICA', 'captain america': 'CAPTAIN_AMERICA',
  'ديدبول': 'DEADPOOL', 'deadpool': 'DEADPOOL',
  'ولفرين': 'WOLVERINE', 'wolverine': 'WOLVERINE',
  'جوكر': 'JOKER', 'الجوكر': 'JOKER', 'joker': 'JOKER',
  'فلاش': 'FLASH', 'flash': 'FLASH',
  'ناروتو': 'NARUTO', 'naruto': 'NARUTO',
  'لوفي': 'LUFFY', 'luffy': 'LUFFY',
  'غوكو': 'GOKU', 'جوكو': 'GOKU', 'goku': 'GOKU',
  'كونان': 'CONAN', 'المحقق كونان': 'CONAN', 'conan': 'CONAN',
  'توم وجيري': 'TOM_AND_JERRY', 'tom and jerry': 'TOM_AND_JERRY',
  'سبونج بوب': 'SPONGEBOB', 'spongebob': 'SPONGEBOB',
  'ميكي ماوس': 'MICKEY_MOUSE', 'mickey mouse': 'MICKEY_MOUSE', 'mickey': 'MICKEY_MOUSE',

  // Football & Sports
  'ميسي': 'MESSI', 'messi': 'MESSI', 'lionel messi': 'MESSI',
  'رونالدو': 'RONALDO', 'كريستيانو': 'RONALDO', 'كريستيانو رونالدو': 'RONALDO', 'ronaldo': 'RONALDO', 'cr7': 'RONALDO', 'cristiano': 'RONALDO', 'cristiano ronaldo': 'RONALDO',
  'محمد صلاح': 'MOHAMED_SALAH', 'صلاح': 'MOHAMED_SALAH', 'salah': 'MOHAMED_SALAH', 'mo salah': 'MOHAMED_SALAH', 'ابو مكة': 'MOHAMED_SALAH',
  'نيمار': 'NEYMAR', 'neymar': 'NEYMAR',
  'مبابي': 'MBAPPE', 'mbappe': 'MBAPPE',
  'هالاند': 'HAALAND', 'haaland': 'HAALAND',
  'الاهلي': 'AHLY', 'ahly': 'AHLY', 'al ahly': 'AHLY', 'el ahly': 'AHLY',
  'الزمالك': 'ZAMALEK', 'zamalek': 'ZAMALEK', 'el zamalek': 'ZAMALEK',
  'ريال مدريد': 'REAL_MADRID', 'real madrid': 'REAL_MADRID',
  'برشلونة': 'BARCELONA', 'barcelona': 'BARCELONA', 'barca': 'BARCELONA',
  'ليفربول': 'LIVERPOOL', 'liverpool': 'LIVERPOOL',
  'مانشستر سيتي': 'MAN_CITY', 'manchester city': 'MAN_CITY', 'man city': 'MAN_CITY',
  'مانشستر يونايتد': 'MAN_UNITED', 'manchester united': 'MAN_UNITED', 'man united': 'MAN_UNITED',
  'كرة قدم': 'FOOTBALL', 'كورة': 'FOOTBALL', 'football': 'FOOTBALL', 'soccer': 'FOOTBALL',
  'كرة سلة': 'BASKETBALL', 'باسكت': 'BASKETBALL', 'basketball': 'BASKETBALL',
  'تنس': 'TENNIS', 'tennis': 'TENNIS',
  'سباحة': 'SWIMMING', 'swimming': 'SWIMMING',
  'ملاكمة': 'BOXING', 'boxing': 'BOXING',
  'شطرنج': 'CHESS', 'chess': 'CHESS',

  // Countries & Astronomy
  'مصر': 'EGYPT', 'egypt': 'EGYPT',
  'ايطاليا': 'ITALY', 'italy': 'ITALY',
  'فرنسا': 'FRANCE', 'france': 'FRANCE',
  'اسبانيا': 'SPAIN', 'spain': 'SPAIN',
  'المانيا': 'GERMANY', 'germany': 'GERMANY',
  'انجلترا': 'ENGLAND', 'بريطانيا': 'ENGLAND', 'england': 'ENGLAND', 'uk': 'ENGLAND',
  'امريكا': 'USA', 'america': 'USA', 'usa': 'USA', 'الولايات المتحدة': 'USA',
  'اليابان': 'JAPAN', 'japan': 'JAPAN',
  'الصين': 'CHINA', 'china': 'CHINA',
  'روسيا': 'RUSSIA', 'russia': 'RUSSIA',
  'البرازيل': 'BRAZIL', 'brazil': 'BRAZIL',
  'الارجنتين': 'ARGENTINA', 'argentina': 'ARGENTINA',
  'المريخ': 'MARS', 'mars': 'MARS',
  'المشتري': 'JUPITER', 'jupiter': 'JUPITER',
  'زحل': 'SATURN', 'saturn': 'SATURN',
  'عطارد': 'MERCURY', 'mercury': 'MERCURY',
  'الزهرة': 'VENUS', 'venus': 'VENUS',
  'الارض': 'EARTH', 'earth': 'EARTH',
};

/**
 * Concept index keyed by the NORMALIZED form of every dictionary entry.
 * (The raw dictionary keys contain ال / ة / ى etc. and would never match normalized input.)
 */
const CONCEPT_INDEX: Map<string, string> = (() => {
  const index = new Map<string, string>();
  for (const [phrase, concept] of Object.entries(BILINGUAL_CONCEPTS)) {
    const key = normalizeArabicText(phrase);
    if (key && !index.has(key)) index.set(key, concept);
  }
  return index;
})();

/** Returns the dictionary entries whose normalized form collides with a different concept (for tests). */
export const findConceptCollisions = (): Array<{ key: string; concepts: string[] }> => {
  const seen = new Map<string, Set<string>>();
  for (const [phrase, concept] of Object.entries(BILINGUAL_CONCEPTS)) {
    const key = normalizeArabicText(phrase);
    if (!seen.has(key)) seen.set(key, new Set());
    seen.get(key)!.add(concept);
  }
  return [...seen.entries()]
    .filter(([, set]) => set.size > 1)
    .map(([key, set]) => ({ key, concepts: [...set] }));
};

const hasArabicScript = (str: string): boolean => /[؀-ۿ]/.test(str);
const hasLatinScript = (str: string): boolean => /[a-z]/i.test(str);

/**
 * Looks up the concept for text that is ALREADY normalized (no second normalization pass).
 */
export const getConceptKeyForNormalized = (normalized: string): string | null => {
  if (!normalized) return null;
  const direct = CONCEPT_INDEX.get(normalized);
  if (direct) return direct;

  // English plural: "lions" -> "lion", "burgers" -> "burger"
  if (!hasArabicScript(normalized) && normalized.length > 3 && normalized.endsWith('s')) {
    return CONCEPT_INDEX.get(normalized.slice(0, -1)) ?? null;
  }
  return null;
};

/**
 * Returns concept key for a raw or normalized answer if present in dictionary
 */
export const getConceptKey = (text: string): string | null => {
  if (!text) return null;
  return getConceptKeyForNormalized(normalizeArabicText(text));
};

/**
 * Transliterates Arabic characters to Latin phonetic equivalents (display/debug helper).
 */
export const transliterateArabicToLatin = (text: string): string => {
  const charMap: Record<string, string> = {
    'ا': 'a', 'أ': 'a', 'إ': 'e', 'آ': 'a', 'ٱ': 'a',
    'ب': 'b',
    'ت': 't', 'ط': 't',
    'ث': 'th', 'س': 's', 'ص': 's',
    'ج': 'g', // Egyptian pronunciation (e.g. gitar, burger)
    'ح': 'h', 'ه': 'h',
    'خ': 'kh',
    'د': 'd', 'ض': 'd',
    'ذ': 'z', 'ز': 'z', 'ظ': 'z',
    'ر': 'r',
    'ش': 'sh',
    'ع': 'a',
    'غ': 'gh',
    'ف': 'f',
    'ق': 'k', 'ك': 'k',
    'ل': 'l',
    'م': 'm',
    'ن': 'n',
    'و': 'o',
    'ي': 'i', 'ى': 'i',
    'ة': 'a',
  };
  return text
    .split('')
    .map((c) => charMap[c] ?? c)
    .join('');
};

/* ------------------------------------------------------------------ */
/* Cross-script (Arabic <-> English / Franco) consonant skeletons      */
/* ------------------------------------------------------------------ */

// Arabic letter -> consonant class. Vowel-ish letters (ا و ي ع ء) are dropped, like Latin vowels.
const ARABIC_SKELETON: Record<string, string> = {
  'ب': 'b', 'ت': 't', 'ط': 't', 'ث': 's', 'س': 's', 'ص': 's',
  'ج': 'g', 'ح': 'h', 'ه': 'h', 'خ': 'x', 'د': 'd', 'ض': 'd',
  'ذ': 'z', 'ز': 'z', 'ظ': 'z', 'ر': 'r', 'ش': 'S', 'غ': 'G',
  'ف': 'f', 'ق': 'k', 'ك': 'k', 'ل': 'l', 'م': 'm', 'ن': 'n',
};

const collapseDoubles = (s: string): string => s.replace(/(.)\1+/g, '$1');

const arabicSkeleton = (word: string): string => {
  // Final ه is usually a taa marbuta (شاورمة -> shawarma), not a pronounced h
  const w = word.length > 2 && word.endsWith('ه') ? word.slice(0, -1) : word;
  let out = '';
  for (const ch of w) {
    if (ARABIC_SKELETON[ch]) out += ARABIC_SKELETON[ch];
    else if (/\d/.test(ch)) out += ch;
  }
  return collapseDoubles(out);
};

const latinSkeleton = (word: string): string => {
  let w = word.toLowerCase().replace(/x/g, 'ks');
  // Franco-Arabic digits (only when mixed with letters, e.g. "7elw", "3asal", "5ara")
  if (/[a-z]/.test(w) && /\d/.test(w)) {
    w = w
      .replace(/2/g, '')
      .replace(/3/g, '')
      .replace(/5/g, 'x')
      .replace(/6/g, 't')
      .replace(/7/g, 'h')
      .replace(/8/g, 'G')
      .replace(/9/g, 'k');
  }
  w = w
    .replace(/sh|ch/g, 'S')
    .replace(/kh/g, 'x')
    .replace(/gh/g, 'G')
    .replace(/th/g, 's')
    .replace(/ph/g, 'f')
    .replace(/ck|q|c/g, 'k')
    .replace(/j/g, 'g')
    .replace(/p/g, 'b')
    .replace(/v/g, 'f')
    .replace(/[aeiouyw'`]/g, '');
  return collapseDoubles(w);
};

const crossScriptSimilarity = (a: string, b: string): number => {
  const arabic = hasArabicScript(a) ? a : b;
  const latin = arabic === a ? b : a;
  const sa = arabicSkeleton(arabic);
  const sl = latinSkeleton(latin);
  if (!sa || !sl) return 0;
  if (sa === sl && sa.length >= 2) return 0.95;
  if (Math.min(sa.length, sl.length) >= 4 && calculateLevenshteinDistance(sa, sl) <= 1) return 0.9;
  return 0;
};

/* ------------------------------------------------------------------ */
/* Word & phrase similarity                                            */
/* ------------------------------------------------------------------ */

// Words that add no meaning to a "favourite X" answer (normalized form).
const FILLER_WORDS = new Set([
  'جدا', 'اوي', 'قوي', 'خالص', 'بجد', 'موت', 'بيحب', 'يحب', 'بحب', 'احب', 'بيموت', 'بموت', 'في',
  'very', 'so', 'much', 'really', 'love', 'loves', 'i', 'he', 'she', 'my', 'his', 'her',
  'favorite', 'favourite', 'is',
]);

// Words that flip the meaning of an answer. Two answers with different polarity are never duplicates.
const NEGATION_WORDS = new Set([
  'مش', 'مو', 'مب', 'لا', 'ما', 'مبيحبش', 'ميحبش', 'مبحبش', 'بيكره', 'يكره', 'بكره', 'اكره',
  'not', 'no', 'dont', 'doesnt', 'never', 'hate', 'hates',
]);

const VOWEL_LETTERS = new Set(['ا', 'و', 'ي']);

/** true when `longer` is `shorter` with exactly one extra long-vowel letter (سالمون vs سلمون) */
const isSingleVowelInsertion = (shorter: string, longer: string): boolean => {
  if (longer.length !== shorter.length + 1) return false;
  for (let i = 0; i < longer.length; i++) {
    if (VOWEL_LETTERS.has(longer[i]) && longer.slice(0, i) + longer.slice(i + 1) === shorter) {
      return true;
    }
  }
  return false;
};

/**
 * Similarity between two single normalized words (0.0 - 1.0).
 * Deliberately strict: short words must match exactly (or via the concept dictionary),
 * because in Arabic one letter changes the meaning (كلب / قلب, نمر / تمر, النمل / النحل).
 */
export const calculateWordSimilarity = (x: string, y: string): number => {
  if (x === y) return 1.0;
  if (!x || !y) return 0.0;

  const cx = getConceptKeyForNormalized(x);
  const cy = getConceptKeyForNormalized(y);
  if (cx && cy) return cx === cy ? 1.0 : 0.0;

  // Numbers only match exactly (handled above)
  if (/^\d+$/.test(x) || /^\d+$/.test(y)) return 0.0;

  const xArabic = hasArabicScript(x);
  const yArabic = hasArabicScript(y);
  if (xArabic !== yArabic) return crossScriptSimilarity(x, y);

  // Same script: stems / plurals
  if (xArabic) {
    const sx = stemArabicWord(x);
    const sy = stemArabicWord(y);
    if (sx === sy && sx.length >= 3) return 0.95;
  } else {
    const px = x.replace(/(es|s)$/, '');
    const py = y.replace(/(es|s)$/, '');
    if (px === py && px.length >= 3) return 0.95;
  }

  const minLen = Math.min(x.length, y.length);
  const maxLen = Math.max(x.length, y.length);

  // Short words: exact / concept / stem only
  if (minLen <= 4) return 0.0;

  // Spelling variants with one long vowel more or less (سالمون / سلمون), only for longer words
  if (maxLen >= 6) {
    const [s, l] = x.length < y.length ? [x, y] : [y, x];
    if (isSingleVowelInsertion(s, l)) return 0.9;
  }

  // Typos: 1 edit for 6-7 letter words, 2 edits for 8+ letter words
  const dist = calculateLevenshteinDistance(x, y);
  const allowed = maxLen >= 8 ? 2 : maxLen >= 6 ? 1 : 0;
  if (dist <= allowed) return 0.9;

  return parseFloat(Math.max(0, 1 - dist / maxLen).toFixed(2));
};

const contentTokens = (normalized: string): string[] => {
  const tokens = normalized.split(' ').filter(Boolean);
  const content = tokens.filter((t) => !FILLER_WORDS.has(t));
  return content.length > 0 ? content : tokens;
};

const isNegated = (tokens: string[]): boolean => tokens.some((t) => NEGATION_WORDS.has(t));

const numberSet = (tokens: string[]): string =>
  tokens
    .filter((t) => /^\d+$/.test(t)) // standalone numbers only ("7elw" is Franco, not a number)
    .sort()
    .join(',');

/**
 * Calculates similarity (0.0 to 1.0) between two Arabic, English, Franco or mixed answers.
 *
 * Pipeline:
 *  1. Normalization (diacritics, letter variants, articles, digits...) -> exact match = 1.0
 *  2. Concept dictionary: same concept = 1.0, DIFFERENT concepts = 0.0 (اسد ≠ اسود, red ≠ read)
 *  3. Filler words removed ("بيحب القهوة جدا" == "قهوة"); negation/polarity must agree
 *  4. Numbers must agree ("gta 5" ≠ "gta 4", "1000" ≠ "100")
 *  5. Word-by-word comparison: EVERY word must match (محمد منير ≠ محمد فؤاد)
 */
export const calculateSimilarity = (textA: string, textB: string): number => {
  const normA = normalizeArabicText(textA);
  const normB = normalizeArabicText(textB);

  if (normA === normB) return normA.length ? 1.0 : 0.0;
  if (!normA.length || !normB.length) return 0.0;

  // 1. Whole-answer concept match / mismatch
  const conceptA = getConceptKeyForNormalized(normA);
  const conceptB = getConceptKeyForNormalized(normB);
  if (conceptA && conceptB) return conceptA === conceptB ? 1.0 : 0.0;

  // 2. Content words + polarity
  const tokensA = contentTokens(normA);
  const tokensB = contentTokens(normB);
  if (isNegated(tokensA) !== isNegated(tokensB)) return 0.0;

  const phraseA = tokensA.join(' ');
  const phraseB = tokensB.join(' ');
  if (phraseA === phraseB) return 1.0;

  const phraseConceptA = getConceptKeyForNormalized(phraseA);
  const phraseConceptB = getConceptKeyForNormalized(phraseB);
  if (phraseConceptA && phraseConceptB) return phraseConceptA === phraseConceptB ? 1.0 : 0.0;

  // 3. Numbers must agree
  if (numberSet(tokensA) !== numberSet(tokensB)) return 0.0;

  // 4. Same words written joined / split ("ايس كريم" vs "ايسكريم", "spider man" vs "spiderman")
  if (tokensA.join('') === tokensB.join('')) return 0.95;

  // 5. Word-by-word: different word counts => different answers ("ازرق" vs "ازرق فاتح")
  if (tokensA.length !== tokensB.length) return 0.0;

  if (tokensA.length === 1) {
    return calculateWordSimilarity(tokensA[0], tokensB[0]);
  }

  // Order-insensitive: every word must find a good partner on the other side
  const bestMatches = (from: string[], to: string[]) =>
    from.map((w) => Math.max(...to.map((v) => calculateWordSimilarity(w, v))));
  const score = Math.min(...bestMatches(tokensA, tokensB), ...bestMatches(tokensB, tokensA));

  return parseFloat(score.toFixed(2));
};

/**
 * Determines if two answers are semantically/textually duplicate (>= threshold)
 */
export const isSemanticDuplicate = (
  answerA: string,
  answerB: string,
  threshold: number = NLP_CONFIG.DUPLICATE_THRESHOLD
): boolean => {
  return calculateSimilarity(answerA, answerB) >= threshold;
};
