import type { Config } from 'tailwindcss';

export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        zoltree: {
          navy: '#0B1F3A',
          navyLight: '#132D52',
          emerald: '#10B981',
          teal: '#0D9488',
        },
      },
    },
  },
  plugins: [],
} satisfies Config;
