const accents = {
  red: '#ffaaa5', rose: '#ffafc4', amber: '#f9cb80', orange: '#ffb38c',
  violet: '#c8afff', purple: '#d5b6ff', primary: '#ccb5ff', indigo: '#b6baff',
  blue: '#a4caff', sky: '#91d8ff', emerald: '#81dfbc', green: '#97e6ac',
  cyan: '#88dfef', yellow: '#f5d480', pink: '#ffb4d2', teal: '#8ee3d5',
};
const tonal = (strong, soft) => Object.fromEntries(
  Object.entries(accents).map(([name]) => [name, {
    50: soft, 100: soft, 200: strong, 300: strong,
  }])
);
const accentText = Object.fromEntries(Object.entries(accents).map(([name, color]) =>
  [name, { 400: color, 500: color, 600: color, 700: color, 800: color, 900: color }]
));

/** @type {import('tailwindcss').Config} */
export default {
  content: [
    './src/**/*.{ts,tsx}',
    './index.html',
  ],
  theme: {
    extend: {
      colors: {
        primary: {
          50: '#f5f3ff',
          100: '#ede9fe',
          200: '#ddd6fe',
          300: '#c4b5fd',
          400: '#a78bfa',
          500: '#8b5cf6',
          600: '#7c3aed',
          700: '#6d28d9',
          800: '#5b21b6',
          900: '#4c1d95',
        },
        surface: '#19191e',
        background: '#09090b',
        sidebar: '#16131f',
        muted: '#aaa7b4',
      },
      backgroundColor: {
        ...tonal('#393344', '#282430'),
        white: '#19191e',
        slate: { 50: '#212127', 100: '#28282f', 200: '#35353e', 300: '#50505b', 800: '#7352ae', 900: '#604193' },
      },
      textColor: {
        ...accentText,
        slate: { 300: '#9896a5', 400: '#aaa8b6', 500: '#b4b1bf', 600: '#c7c4cf', 700: '#dbd8e1', 800: '#efedf4', 900: '#faf9ff' },
      },
      borderColor: {
        ...tonal('#534b61', '#393541'),
        slate: { 50: '#27272e', 100: '#2c2c34', 200: '#36353e', 300: '#514f5b', 900: '#7151a6' },
      },
      fontFamily: {
        sans: [
          '"Segoe UI Variable Text"',
          '"Segoe UI Variable"',
          '"Segoe UI"',
          'system-ui',
          '-apple-system',
          'sans-serif',
        ],
        display: [
          '"Segoe UI Variable Display"',
          '"Segoe UI Variable"',
          '"Segoe UI"',
          'system-ui',
          'sans-serif',
        ],
      },
      transitionTimingFunction: {
        liquid: 'cubic-bezier(0.22, 1, 0.36, 1)',
      },
    },
  },
  plugins: [],
};
