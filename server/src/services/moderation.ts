import { callLlmDetailed } from './ai.ts';

const BANNED_WORDS = [
  'fuck',
  'fck',
  'fuk',
  'fucking',
  'shit',
  'bitch',
  'btch',
  'asshole',
  'bastard',
  'dick',
  'cunt',
  'slut',
  'whore',
  'faggot',
  'nigger',
  'retard',
  'kys',
  'kill yourself',
  'idiot',
  'moron',
  'scum',
  'trash',
  'cheater',
  'match fixing',
  'worthless',
];

const OBFUSCATED_PATTERNS = [
  /\bf+[*\W_]*u?[*\W_]*c+[*\W_]*k+/i,
  /\bs+[*\W_]*h+[*\W_]*[1i!*]+[*\W_]*t+/i,
  /\bb+[*\W_]*[1i!*]+[*\W_]*t+[*\W_]*c+[*\W_]*h+/i,
];

const HARASSMENT_PATTERNS = [
  /\bnobody\s+wants\s+you\b/i,
  /\bno\s+one\s+wants\s+you\b/i,
  /\b(nobody|no\s+one|not|never|shouldn'?t|don'?t)\b[\s\S]{0,40}\balive\b/i,
  /\b(want|wish|hope)\s+you\s+(dead|die|weren'?t\s+alive|not\s+alive)\b/i,
  /\b(go\s+die|you\s+should\s+die|hope\s+you\s+die|kill\s+yourself|kill\s+you|i'?ll\s+kill)\b/i,
  /\bbetter\s+off\s+dead\b/i,
  /\b(pathetic|worthless|stupid|dumb|useless|idiotic|trash|garbage|scum|disgusting|ugly|coward|jerk|clown|fool)\s+(little\s+)?loser\b/i,
  /\bloser\b[\s\S]{0,30}\b(pathetic|worthless|stupid|dumb|useless|idiotic|trash|garbage|scum|disgusting|ugly|coward|die|kill|alive)\b/i,
  /\byou(?:'?re|\s+are)\s+(?:such\s+a\s+|a\s+)?(?:pathetic|worthless|loser|scum|trash)\b/i,
];

function normalizeForModeration(input: string): string {
  return input
    .toLowerCase()
    .replace(/0/g, 'o')
    .replace(/1/g, 'i')
    .replace(/3/g, 'e')
    .replace(/4/g, 'a')
    .replace(/5/g, 's')
    .replace(/7/g, 't')
    .replace(/[@$]/g, (m) => (m === '@' ? 'a' : 's'))
    .replace(/[^a-z0-9\s]/g, '')
    .replace(/(.)\1{2,}/g, '$1$1')
    .replace(/\s+/g, ' ')
    .trim();
}

export function containsAbusiveLanguage(text: string): boolean {
  for (const pattern of OBFUSCATED_PATTERNS) {
    if (pattern.test(text)) return true;
  }
  const normalized = normalizeForModeration(text);
  for (const pattern of HARASSMENT_PATTERNS) {
    if (pattern.test(text) || pattern.test(normalized)) return true;
  }
  const collapsed = normalized.replace(/\s+/g, '');
  for (const word of BANNED_WORDS) {
    if (word.includes(' ')) {
      if (normalized.includes(word)) return true;
    } else {
      const re = new RegExp(`\\b${word}\\b`, 'i');
      if (re.test(normalized) || (word.length >= 4 && collapsed.includes(word))) {
        return true;
      }
    }
  }
  return false;
}

function logModerationDecision(
  path: 'llm' | 'word-list' | 'skipped',
  allowed: boolean,
  reason: string,
): void {
  console.info(`[chat-moderation] path=${path} allowed=${allowed} reason=${reason}`);
}

export async function moderateChatText(text: string): Promise<{
  allowed: boolean;
  reason?: string;
  method: 'wordlist' | 'ai';
}> {
  if (containsAbusiveLanguage(text)) {
    logModerationDecision('word-list', false, 'matched_wordlist_or_harassment_pattern');
    return {
      allowed: false,
      reason: 'Message blocked: contains abusive or disallowed language',
      method: 'wordlist',
    };
  }

  const llm = await callLlmDetailed(
    'You are a strict chat moderator for a sports fan chat. Reply with a single word: SAFE or UNSAFE. Mark UNSAFE if the message contains profanity, slurs, harassment, threats, hate speech, personal attacks, or spam links.',
    text,
    2500,
  );

  if (llm.status === 'ok' && llm.text) {
    if (/\bUNSAFE\b/i.test(llm.text)) {
      logModerationDecision('llm', false, 'llm_unsafe');
      return {
        allowed: false,
        reason: 'Message blocked by AI moderation',
        method: 'ai',
      };
    }
    if (/\bSAFE\b/i.test(llm.text)) {
      logModerationDecision('llm', true, 'llm_safe');
      return { allowed: true, method: 'ai' };
    }
    logModerationDecision('skipped', true, 'llm_ambiguous_fallback_allow');
    return { allowed: true, method: 'wordlist' };
  }

  logModerationDecision('skipped', true, llm.reason);
  return { allowed: true, method: 'wordlist' };
}
