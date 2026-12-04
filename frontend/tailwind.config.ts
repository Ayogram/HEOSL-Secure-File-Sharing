import type { Config } from 'tailwindcss';

const config: Config = {
  content: [
    './src/pages/**/*.{js,ts,jsx,tsx,mdx}',
    './src/components/**/*.{js,ts,jsx,tsx,mdx}',
    './src/app/**/*.{js,ts,jsx,tsx,mdx}',
  ],
  theme: {
    extend: {
      colors: {
        heosl: {
          navy: '#1C306F',
          deep: '#13204C',
          mid: '#3B5294',
          soft: '#6B7DB3',
          tint: '#E9EEF9',
          charcoal: '#4C4C4E',
          slate: '#6B7280',
          bg: '#F4F6FB',
          border: '#DCE2F0',
        },
      },
      fontFamily: {
        serif: ['var(--font-playfair)', 'Georgia', 'serif'],
        sans: ['var(--font-inter)', 'system-ui', '-apple-system', 'sans-serif'],
      },
      borderRadius: {
        heosl: '5px',
      },
      boxShadow: {
        card: '0 1px 3px rgba(19, 32, 76, 0.06), 0 6px 20px rgba(28, 48, 111, 0.05)',
        elevated: '0 8px 30px rgba(19, 32, 76, 0.12)',
      },
    },
  },
  plugins: [],
};

export default config;
