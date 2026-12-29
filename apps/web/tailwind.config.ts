import type { Config } from 'tailwindcss';
import { ACCENT, NEUTRAL } from '@crm/brand';

/**
 * Padding, margins and gaps grow and shrink with Settings → Region & display → Spacing
 * (`--space`, set in globals.css). Only the everyday steps: tiny ones are
 * optical nudges, big ones make room for fixed bars and icons.
 */
const comfort = Object.fromEntries(
  [1.5, 2, 2.5, 3, 3.5, 4, 5, 6].map((n) => [n, `calc(${n / 4}rem * var(--space, 1))`]),
);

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
      padding: comfort,
      margin: comfort,
      gap: comfort,
      space: comfort,
      colors: {
        // Warm stone in place of Tailwind's grey, so every screen picks it up.
        neutral: NEUTRAL,
        accent: ACCENT,
      },
      fontFamily: {
        // Inter, bundled (no network at build or run time), with optical
        // sizing so big headings tighten up on their own.
        sans: [
          '"Inter Variable"',
          'Inter',
          '-apple-system',
          'BlinkMacSystemFont',
          '"Segoe UI"',
          'ui-sans-serif',
          'system-ui',
          'sans-serif',
        ],
        display: ['"Inter Variable"', 'Inter', '-apple-system', 'ui-sans-serif', 'system-ui'],
      },
      boxShadow: {
        card: '0 1px 2px 0 rgb(9 9 11 / 0.04)',
        lift: '0 1px 2px 0 rgb(9 9 11 / 0.04), 0 12px 32px -16px rgb(9 9 11 / 0.16)',
        pop: '0 24px 48px -12px rgb(9 9 11 / 0.25), 0 4px 12px -4px rgb(9 9 11 / 0.08)',
        // Glossy buttons: a top highlight, a hairline edge and a soft glow.
        gloss:
          'inset 0 1px 0 0 rgb(255 255 255 / 0.22), 0 0 0 1px rgb(9 9 11 / 0.9), 0 1px 2px 0 rgb(9 9 11 / 0.2)',
        'gloss-accent':
          'inset 0 1px 0 0 rgb(255 255 255 / 0.28), 0 0 0 1px theme(colors.accent.600), 0 4px 14px -4px rgb(239 90 60 / 0.55)',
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
