import type { Config } from "tailwindcss";

const config: Config = {
  content: ["./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        surface: "#FAFAFB",
        ink: "#111827",
        inkSoft: "#52525B",
        saffron: "#FF5C1C",
        saffronDeep: "#D94308",
        cobalt: "#2563EB",
        emeraldPop: "#059669",
        amberPop: "#D97706",
        card: "#FFFFFF",
        line: "#111827",
        lineSoft: "#D4D4D8",
      },
      fontFamily: {
        sans: [
          "system-ui",
          "-apple-system",
          "Segoe UI",
          "Roboto",
          "Noto Sans",
          "sans-serif",
        ],
      },
      borderRadius: {
        card: "12px",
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
