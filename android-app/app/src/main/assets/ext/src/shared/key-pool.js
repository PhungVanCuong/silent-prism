/**
 * Backward-compatible facade re-exporting `ApiKeyPoolManager` (alias `GeminiKeyPool`)
 * and dynamic multi-key concurrency utilities from `apiKeyPool.js`.
 */
import {
  ApiKeyPoolManager,
  COOLDOWN_TIERS_MS,
  MAX_TOTAL_CONCURRENCY,
  parseBulkApiKeys,
  computeDynamicConcurrency,
  maskApiKey,
  parseRetryAfterMs
} from "./apiKeyPool.js";

export {
  ApiKeyPoolManager,
  ApiKeyPoolManager as GeminiKeyPool,
  COOLDOWN_TIERS_MS,
  MAX_TOTAL_CONCURRENCY,
  parseBulkApiKeys,
  computeDynamicConcurrency,
  maskApiKey,
  parseRetryAfterMs
};

export function computeAdaptiveConcurrency(apiKeyCount, perKeySetting = 2) {
  return computeDynamicConcurrency(apiKeyCount, perKeySetting);
}
