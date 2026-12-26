import { config } from '../config.ts';
import { callLlm } from './ai.ts';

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
];

const OBFUSCATED_PATTERNS = [
  /\bf+[*\W_]*u?[*\W_]*c+[*\W_]*k+/i,
  /\bs+[*\W_]*h+[*\W_]*[1i!*]+[*\W_]*t+/i,
  /\bb+[*\W_]*[1i!*]+[*\W_]*t+[*\W_]*c+[*\W_]*h+/i,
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

export async function moderateChatText(text: string): Promise<{
  allowed: boolean;
  reason?: string;
  method: 'wordlist' | 'ai';
}> {
  if (containsAbusiveLanguage(text)) {
    return {
      allowed: false,
      reason: 'Message blocked: contains abusive or disallowed language',
      method: 'wordlist',
    };
  }

  if (config.aiProvider !== 'none') {
    const verdict = await callLlm(
      'You are a strict chat moderator for a sports fan chat. Reply with a single word: SAFE or UNSAFE. Mark UNSAFE if the message contains profanity, slurs, harassment, threats, hate speech, or spam links.',
      text,
      2500,
    );
    if (verdict && /\bUNSAFE\b/i.test(verdict)) {
      return {
        allowed: false,
        reason: 'Message blocked by AI moderation',
        method: 'ai',
      };
    }
    if (verdict && /\bSAFE\b/i.test(verdict)) {
      return { allowed: true, method: 'ai' };
    }
  }

  return { allowed: true, method: 'wordlist' };
}
