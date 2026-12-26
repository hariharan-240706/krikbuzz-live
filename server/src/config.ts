function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing environment variable: ${name}`);
  return value;
}

export type AiProvider = 'groq' | 'gemini' | 'none';

function resolveAiProvider(): AiProvider {
  const explicit = (process.env.AI_PROVIDER ?? '').toLowerCase();
  if (explicit === 'groq' || explicit === 'gemini' || explicit === 'none') {
    return explicit;
  }
  if (process.env.GROQ_API_KEY) return 'groq';
  if (process.env.GEMINI_API_KEY) return 'gemini';
  return 'none';
}

export const config = {
  port: Number(process.env.PORT ?? 3000),
  databaseUrl: required('DATABASE_URL'),
  jwtSecret: required('JWT_SECRET'),
  adminEmail: required('ADMIN_EMAIL').toLowerCase(),
  adminPassword: required('ADMIN_PASSWORD'),
  aiProvider: resolveAiProvider(),
  groqApiKey: process.env.GROQ_API_KEY ?? '',
  groqModel: process.env.GROQ_MODEL ?? 'llama-3.1-8b-instant',
  geminiApiKey: process.env.GEMINI_API_KEY ?? '',
  geminiModel: process.env.GEMINI_MODEL ?? 'gemini-2.0-flash',
  simIntervalMs: Number(process.env.SIM_INTERVAL_MS ?? 2500),
  disableAutoSim: process.env.DISABLE_AUTO_SIM === 'true',
};
