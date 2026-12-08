export type LanguageId =
  | "hinglish"
  | "hindi"
  | "kannada"
  | "tamil"
  | "telugu"
  | "marathi"
  | "english";

export type LanguageSpec = {
  id: LanguageId;
  label: string;
  speechLang: string;
  sample: string;
};

export const LANG_STORAGE_KEY = "vv.lang";

export const SUPPORTED_LANGUAGES: readonly LanguageSpec[] = [
  {
    id: "hinglish",
    label: "Hinglish",
    speechLang: "hi-IN",
    sample: "5 kg chawal Gupta store ko bhej do",
  },
  {
    id: "hindi",
    label: "हिन्दी · Hindi",
    speechLang: "hi-IN",
    sample: "५ किलो चावल गुप्ता स्टोर को भेज दो",
  },
  {
    id: "kannada",
    label: "ಕನ್ನಡ · Kannada",
    speechLang: "kn-IN",
    sample: "ಗುಪ್ತಾ ಸ್ಟೋರ್ ಗೆ 3 ಕಿಲೋ ಸಕ್ಕರೆ ಕೊಡಿ",
  },
  {
    id: "tamil",
    label: "தமிழ் · Tamil",
    speechLang: "ta-IN",
    sample: "சர்மா ஸ்டோர் 4 கிலோ பருப்பு அனுப்புங்க",
  },
  {
    id: "telugu",
    label: "తెలుగు · Telugu",
    speechLang: "te-IN",
    sample: "గుప్తా స్టోర్ 2 కిలో పంచదార పంపండి",
  },
  {
    id: "marathi",
    label: "मराठी · Marathi",
    speechLang: "mr-IN",
    sample: "शर्मा स्टोर ला 2 किलो साखर पाठवा",
  },
  {
    id: "english",
    label: "English",
    speechLang: "en-IN",
    sample: "2 kg rice and 1 litre oil to Patel Mart",
  },
] as const;

export function getLanguageSpec(id: string | null | undefined): LanguageSpec {
  const found = SUPPORTED_LANGUAGES.find((l) => l.id === id);
  return found ?? SUPPORTED_LANGUAGES[0];
}

export function pickSpeechVoice(
  voices: readonly SpeechSynthesisVoice[],
  speechLang: string,
): SpeechSynthesisVoice | undefined {
  if (voices.length === 0) return undefined;
  const targetLower = speechLang.toLowerCase();
  const baseLower = targetLower.split("-")[0];

  const exact = voices.find((v) => v.lang.toLowerCase() === targetLower);
  if (exact) return exact;

  const prefix = voices.find((v) => v.lang.toLowerCase().startsWith(baseLower));
  if (prefix) return prefix;

  const hiExact = voices.find((v) => v.lang.toLowerCase() === "hi-in");
  if (hiExact) return hiExact;

  const hiPrefix = voices.find((v) => v.lang.toLowerCase().startsWith("hi"));
  if (hiPrefix) return hiPrefix;

  return voices[0];
}
