import type { Config } from 'tailwindcss';
import { ACCENT, NEUTRAL } from '@crm/brand';

export default {
  content: ['./src/**/*.{ts,tsx}'],
  // Follows the system by default; <html class="light|dark"> (set from the
  // theme picker, see ThemeScript) overrides it.
  darkMode: [
    'variant',
    ['@media (prefers-color-scheme: dark) { &:not(.light, .light *) }', '&:is(.dark, .dark *)'],
  ],
  theme: {
    extend: {
      colors: {
        // Warm stone in place of Tailwind's grey, so every screen picks it up.
        neutral: NEUTRAL,
        accent: ACCENT,
      },
      fontFamily: {
        sans: [
          '-apple-system',
          'BlinkMacSystemFont',
          '"SF Pro Text"',
          '"Inter var"',
          'Inter',
          '"Segoe UI"',
          'Roboto',
          'ui-sans-serif',
          'system-ui',
          'sans-serif',
        ],
        display: [
          '-apple-system',
          'BlinkMacSystemFont',
          '"SF Pro Display"',
          '"Inter var"',
          'Inter',
          '"Segoe UI"',
          'ui-sans-serif',
          'system-ui',
          'sans-serif',
        ],
      },
      boxShadow: {
        card: '0 1px 2px 0 rgb(28 25 23 / 0.04), 0 1px 3px 0 rgb(28 25 23 / 0.04)',
        lift: '0 4px 12px -2px rgb(28 25 23 / 0.08), 0 2px 4px -2px rgb(28 25 23 / 0.06)',
        pop: '0 16px 40px -8px rgb(28 25 23 / 0.22), 0 4px 12px -4px rgb(28 25 23 / 0.1)',
      },
      keyframes: {
        'fade-in': { from: { opacity: '0' }, to: { opacity: '1' } },
        'rise-in': {
          from: { opacity: '0', transform: 'translateY(4px)' },
          to: { opacity: '1', transform: 'none' },
        },
        'pop-in': {
          from: { opacity: '0', transform: 'scale(0.97)' },
          to: { opacity: '1', transform: 'none' },
        },
        shimmer: { from: { backgroundPosition: '200% 0' }, to: { backgroundPosition: '-200% 0' } },
      },
      animation: {
        'fade-in': 'fade-in 160ms ease-out both',
        'rise-in': 'rise-in 220ms cubic-bezier(0.2, 0.8, 0.2, 1) both',
        'pop-in': 'pop-in 160ms cubic-bezier(0.2, 0.8, 0.2, 1) both',
        shimmer: 'shimmer 1.6s linear infinite',
      },
    },
  },
  plugins: [],
} satisfies Config;
