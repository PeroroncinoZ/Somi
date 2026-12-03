/**
 * ElevenLabs API keys: current keys start with "sk_"; older ones are 32 hex
 * characters. The Test button is the real check.
 */
export const ELEVENLABS_KEY_PATTERN = /^(sk_[A-Za-z0-9]{20,200}|[a-f0-9]{32})$/;
