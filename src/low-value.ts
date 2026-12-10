import type { LineEvent } from './types.js';

/**
 * Pure thanks / sign-off tokens. A message is thanks-only when, after stripping
 * whitespace, punctuation, emoji and symbols, it is only these words (repeats
 * and combinations allowed). Confirmations such as 好的 / OK are not in this list.
 * 晚安 is the standard form of the listed 晩安.
 */
export const LOW_VALUE_THANKS_WORDS = [
  '謝謝', '謝啦', '謝謝你', '謝謝您', '謝謝啦', '感謝', '感恩',
  '3Q', '3q', 'thx', 'thanks', 'thank you',
  '辛苦了', '掰掰', '掰', '拜拜', 'bye', '881', '晩安', '晚安',
] as const;

export type LowValueReason = 'sticker_only' | 'emoji_only' | 'thanks_only';

const KEYCAP = /[#*0-9]\uFE0F?\u20E3/g;
const PICTO = /\p{Extended_Pictographic}/gu;
const EMOJI_EXTRA = /\p{Emoji_Modifier}|\p{Regional_Indicator}|[\u200D\uFE0F\uFE0E]/gu;
const NOISE = /[\s\p{P}\p{S}\p{C}\p{M}]/gu;
const QUESTION = /[?？]/;

/** Drop emoji (including LINE `$` placeholders, keycaps and joiners) then punctuation and whitespace. */
export function compactLowValueText(text: string): string {
  return text.replace(KEYCAP, '').replace(PICTO, '').replace(EMOJI_EXTRA, '').replace(/\$/g, '').replace(NOISE, '').toLowerCase();
}

const thanksWords = [...new Set(LOW_VALUE_THANKS_WORDS.map(compactLowValueText))].filter(Boolean).sort((a, b) => b.length - a.length);

function isThanksOnly(compact: string): boolean {
  let rest = compact;
  while (rest) {
    const word = thanksWords.find(item => rest.startsWith(item));
    if (!word) return false;
    rest = rest.slice(word.length);
  }
  return true;
}

/** Why this customer message should not be relayed or auto-replied. Null means keep current behavior. */
export function lowValueReason(event: LineEvent): LowValueReason | null {
  if (event.type !== 'message' || !event.message) return null;
  if (event.message.type === 'sticker') return 'sticker_only';
  if (event.message.type !== 'text') return null;
  const text = event.message.text ?? '';
  // A question is never a pure sign-off, even if the other characters are thanks.
  if (QUESTION.test(text)) return null;
  const compact = compactLowValueText(text);
  if (!compact) return 'emoji_only';
  if (isThanksOnly(compact)) return 'thanks_only';
  return null;
}
