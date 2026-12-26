import "@testing-library/jest-dom/vitest";

Object.defineProperty(window, "scrollTo", {
  writable: true,
  value: () => {},
});

Object.defineProperty(window, "matchMedia", {
  writable: true,
  value: (query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => {},
  }),
});

// The rules and the data with the English version on: FEMINI_TEST_LANG=en npx vitest run src/femini/domain src/femini/data
// Every one of these tests must pass as it does in Arabic: the language never changes what is saved, counted or refused.
if (process.env.FEMINI_TEST_LANG === "en") {
  const [{ installEnglish }, { DATA_EN, knownWords }, { default: en }] = await Promise.all([import("@/femini/i18n/tr"), import("@/femini/i18n/words"), import("@/femini/i18n/en.json")]);
  installEnglish({ ...DATA_EN, ...en }, knownWords(en));
}
