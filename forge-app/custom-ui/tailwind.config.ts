import type { Config } from "tailwindcss";

const config: Config = {
  content: [
    "./index.html",
    "./src/**/*.{ts,tsx}",
    "../../src/components/**/*.{ts,tsx}",
  ],
  theme: {
    extend: {
      colors: {
        surface: "#FAFAFB",
        card: "#FFFFFF",
        ink: "#111827",
        inkSoft: "#52525B",
        muted: "#52525B",
        line: "#111827",
        lineSoft: "#D4D4D8",
        saffron: "#FF5C1C",
        saffronDark: "#E0480D",
        saffronTint: "#FFF3EC",
        cobalt: "#2563EB",
        cobaltTint: "#EFF6FF",
        emeraldPop: "#059669",
        emeraldTint: "#ECFDF5",
        amberPop: "#D97706",
        amberTint: "#FFFBEB",
        khata: "#D97706",
        khataTint: "#FFFBEB",
        wasooli: "#059669",
        wasooliTint: "#ECFDF5",
        stockOk: "#059669",
        stockLow: "#D97706",
      },
      boxShadow: {
        neo: "3px 3px 0 #111827",
        "neo-sm": "2px 2px 0 #111827",
        "neo-lg": "4px 4px 0 #111827",
      },
    },
  },
  plugins: [],
};

export default config;
