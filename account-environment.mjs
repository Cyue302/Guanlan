// Host credentials never flow into a personal account worker.
export const privateEnvironmentKey=key=>/^(?:AWS_|GUANLAN_SYNC_|APCA_|FINNHUB_API_KEY$|OPENAI_API_KEY$|ANTHROPIC_API_KEY$|GOOGLE_API_KEY$|GEMINI_API_KEY$|GUANLAN_PAIRING_FILE$)/.test(key);
