import type { PoolClient } from 'pg';
import { pool } from '../../config/db.js';
import {
  normalizeArabicText,
  calculateSimilarity,
  getConceptKeyForNormalized,
  NLP_CONFIG,
} from '../../utils/arabic.nlp.js';

export interface CanonicalResolution {
  rawText: string;
  normalizedText: string;
  canonicalKey: string;
  isCustomSecret: boolean;
}

/** Canonical keys with this prefix are system placeholders (e.g. timeout "no answer") and never collide. */
export const SKIP_KEY_PREFIX = 'SKIP:';

type Queryable = Pick<PoolClient, 'query'>;

/* ------------------------------------------------------------------ */
/* answer_aliases cache                                                */
/* ------------------------------------------------------------------ */
// Aliases are re-normalized with the CURRENT normalizer when loaded, so stored values like
// "الهضبة" still match input normalized to "هضبه". The table is small, so keep it in memory.
const ALIAS_CACHE_TTL_MS = 5 * 60 * 1000;
let aliasCache: { loadedAt: number; index: Map<string, string> } | null = null;

const getAliasIndex = async (): Promise<Map<string, string>> => {
  if (aliasCache && Date.now() - aliasCache.loadedAt < ALIAS_CACHE_TTL_MS) {
    return aliasCache.index;
  }
  const result = await pool.query(`
    SELECT aa.alias_normalized, ca.canonical_key
    FROM answer_aliases aa
    JOIN canonical_answers ca ON aa.canonical_id = ca.id;
  `);
  const index = new Map<string, string>();
  for (const row of result.rows) {
    const key = normalizeArabicText(row.alias_normalized);
    if (key && !index.has(key)) index.set(key, row.canonical_key);
  }
  aliasCache = { loadedAt: Date.now(), index };
  return index;
};

/** Clears the alias cache (call after inserting new aliases). */
export const invalidateAliasCache = () => {
  aliasCache = null;
};

/**
 * Resolves a player's raw answer into a standardized Canonical Key
 * Handles multi-lingual synonyms, dialects, and falls back to dynamic custom hashes.
 */
export const resolveCanonicalAnswer = async (rawText: string): Promise<CanonicalResolution> => {
  const normalizedText = normalizeArabicText(rawText);

  if (!normalizedText) {
    return {
      rawText,
      normalizedText: '',
      canonicalKey: 'EMPTY',
      isCustomSecret: true,
    };
  }

  // 1. In-memory bilingual concepts (e.g. 'جيتار' / 'guitar' -> 'GUITAR', 'احمر' / 'red' -> 'RED')
  const conceptKey = getConceptKeyForNormalized(normalizedText);
  if (conceptKey) {
    return { rawText, normalizedText, canonicalKey: conceptKey, isCustomSecret: false };
  }

  // 2. answer_aliases table (normalized in memory)
  try {
    const aliasKey = (await getAliasIndex()).get(normalizedText);
    if (aliasKey) {
      return { rawText, normalizedText, canonicalKey: aliasKey, isCustomSecret: false };
    }
  } catch (err) {
    console.warn('Could not load answer aliases, continuing without them:', err);
  }

  // 3. Open-ended / custom secret answer fallback
  return {
    rawText,
    normalizedText,
    canonicalKey: `CUSTOM:${normalizedText}`,
    isCustomSecret: true,
  };
};

/**
 * Checks if an answer is duplicate or semantically similar to any other player's answer in the current round.
 * Pass `db` (a transaction client) to run the check inside the caller's transaction.
 */
export const isCanonicalAnswerTakenInRound = async (
  roundId: string,
  canonicalKey: string,
  currentPlayerId: string,
  candidateText?: string,
  db: Queryable = pool
): Promise<boolean> => {
  const query = `
    SELECT id, raw_text, normalized_text, canonical_key
    FROM round_answers
    WHERE round_id = $1
      AND game_player_id != $2;
  `;

  const result = await db.query(query, [roundId, currentPlayerId]);

  if (result.rows.length === 0) {
    return false;
  }

  const candidateNorm = candidateText ? normalizeArabicText(candidateText) : '';

  for (const row of result.rows) {
    // Timeout placeholders never block anyone
    if (typeof row.canonical_key === 'string' && row.canonical_key.startsWith(SKIP_KEY_PREFIX)) {
      continue;
    }

    // 1. Exact canonical key match (e.g. synonyms like burger/hamburger)
    if (canonicalKey && canonicalKey !== 'EMPTY' && row.canonical_key === canonicalKey) {
      return true;
    }

    // 2. Normalized text match
    if (candidateNorm && row.normalized_text === candidateNorm) {
      return true;
    }

    // 3. NLP similarity (spelling variants, Franco, cross-language, typos)
    if (candidateText && row.raw_text) {
      const similarity = calculateSimilarity(candidateText, row.raw_text);
      if (similarity >= NLP_CONFIG.DUPLICATE_THRESHOLD) {
        return true;
      }
    }
  }

  return false;
};
