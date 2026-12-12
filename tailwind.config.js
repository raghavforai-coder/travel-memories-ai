/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        ivory: { DEFAULT: '#faf7f2', 50: '#fdfbf8', 100: '#faf7f2', 200: '#f1eae0', 300: '#e7dccb' },
        charcoal: { DEFAULT: '#1c1917', 700: '#44403c', 800: '#292524', 900: '#1c1917' },
        clay: { DEFAULT: '#b45309', light: '#d97706' },
        sage: '#6b7f5e',
        sand: '#a8a29e',
      },
      fontFamily: {
        serif: ['Fraunces', 'Georgia', 'serif'],
        sans: ['Inter', 'system-ui', '-apple-system', 'sans-serif'],
      },
      boxShadow: {
        soft: '0 8px 32px rgba(28,25,23,0.08)',
        lift: '0 16px 48px rgba(28,25,23,0.14)',
        glow: '0 0 0 1px rgba(180,83,9,0.15), 0 12px 40px rgba(180,83,9,0.18)',
      },
      borderRadius: { '4xl': '2rem' },
      animation: {
        fadeUp: 'fadeUp .55s cubic-bezier(.22,1,.36,1) both',
        shimmer: 'shimmer 1.8s linear infinite',
        pulseSoft: 'pulseSoft 2.4s ease-in-out infinite',
      },
      keyframes: {
        fadeUp: { from: { opacity: '0', transform: 'translateY(14px)' }, to: { opacity: '1', transform: 'translateY(0)' } },
        shimmer: { from: { backgroundPosition: '-400px 0' }, to: { backgroundPosition: '400px 0' } },
        pulseSoft: { '0%,100%': { opacity: '1' }, '50%': { opacity: '.55' } },
      },
    },
  },
  plugins: [],
};
