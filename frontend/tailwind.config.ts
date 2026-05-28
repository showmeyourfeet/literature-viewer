import type { Config } from 'tailwindcss';

const v = (name: string) => `rgb(var(--${name}) / <alpha-value>)`;

export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  darkMode: 'class',
  theme: {
    extend: {
      fontFamily: {
        sans: [
          'Inter',
          'ui-sans-serif',
          'system-ui',
          '-apple-system',
          'Segoe UI',
          'Roboto',
          'sans-serif',
        ],
        serif: ['"Source Serif 4"', 'Georgia', 'serif'],
        mono: ['"JetBrains Mono"', 'ui-monospace', 'SFMono-Regular', 'monospace'],
      },
      colors: {
        paper: v('paper'),
        ink: {
          50: v('ink-50'),
          100: v('ink-100'),
          200: v('ink-200'),
          300: v('ink-300'),
          400: v('ink-400'),
          500: v('ink-500'),
          600: v('ink-600'),
          700: v('ink-700'),
          800: v('ink-800'),
          900: v('ink-900'),
        },
        accent: {
          DEFAULT: v('accent'),
          600: v('accent-600'),
        },
      },
      boxShadow: {
        sheet: '0 1px 2px rgb(var(--ink-900) / 0.04), 0 8px 24px rgb(var(--ink-900) / 0.06)',
        popover: '0 8px 32px rgb(var(--ink-900) / 0.12)',
      },
      borderRadius: {
        xl2: '1rem',
      },
    },
  },
  plugins: [],
} satisfies Config;
