/** @type {import('tailwindcss').Config} */
export default {
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {
      colors: {
        // black on white; color only for status (red/green) and small menu-group markers
        primary: "#111111",
        "primary-active": "#000000",
        ink: "#111111",
        "ink-soft": "#333333",
        muted: "#5f5f5f",
        line: "#e3e3e3",
        "line-strong": "#bdbdbd",
        accent: "#111111",
        "accent-dark": "#000000",
        "accent-soft": "#efefef",
        green: "#3f7550",
        "green-soft": "#e1ebe3",
        red: "#a9483c",
        "red-dark": "#8a3a30",
        "red-soft": "#f3e2de",
        sand: "#7a5c3e",
        "sand-soft": "#ede5db",
        plum: "#6e5378",
        "plum-soft": "#ebe3ee",
        teal: "#36706d",
        "teal-soft": "#dcebe9",
        ochre: "#7d6320",
        "ochre-soft": "#f1e9d3",
        surface: "#ffffff",
        "surface-2": "#f4f4f4",
        bg: "#ffffff",
      },
      fontFamily: {
        sans: ['"Inter"', "-apple-system", "BlinkMacSystemFont", '"Segoe UI"', "sans-serif"],
        // headings share the body face; kept so existing font-serif classes still resolve
        serif: ['"Inter"', "-apple-system", '"Segoe UI"', "sans-serif"],
      },
      // softer weights: the heaviest text in the app is semibold
      fontWeight: {
        medium: "500",
        semibold: "500",
        bold: "600",
      },
      fontSize: {
        xs: ["0.875rem", { lineHeight: "1.25rem" }],
        sm: ["0.9375rem", { lineHeight: "1.4rem" }],
      },
      borderRadius: {
        // by role: 12px main buttons and big cards, 10px content cards, 6px inputs and chips
        DEFAULT: "6px",
        sm: "6px",
        md: "10px",
        lg: "12px",
        xl: "12px",
        full: "9999px",
      },
    },
    corePlugins: {
      preflight: false,
    },
  },
  plugins: [],
}
