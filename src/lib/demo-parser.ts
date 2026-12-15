// Deprecated shim kept temporarily until Slice D/E updates forge-app/scripts imports to @/lib/local-nlu.
export {
  detectInputLanguage,
  mergeLocalClarification,
  mergeLocalClarification as mergeDemoClarification,
  normalizeDevanagari,
  parseLocalEntry,
  parseLocalEntry as parseDemo,
  parseLocalUtterance,
  parseLocalUtterance as parseDemoUtterance,
  type ExistingDraftInput,
  type LocalNluContext,
} from "./local-nlu";
