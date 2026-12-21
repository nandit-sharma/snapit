/** @type {import('tailwindcss').Config} */
export default {
  darkMode: 'class',
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['"Plus Jakarta Sans"', 'Inter', 'system-ui', 'sans-serif'],
        display: ['"Space Grotesk"', '"Plus Jakarta Sans"', 'system-ui', 'sans-serif'],
      },
      colors: {
        brand: {
          50: '#eff6ff',
          100: '#dbeafe',
          200: '#bfdbfe',
          300: '#93c5fd',
          400: '#60a5fa',
          500: '#2563eb',
          600: '#1d4ed8',
          700: '#1e3a8a',
          800: '#172554',
          900: '#0f172a',
        },
        surface: {
          light: '#f4f6fb',
          card: '#ffffff',
          dark: '#090d16',
          darkCard: '#111827',
          darkElev: '#182235',
        },
      },
      boxShadow: {
        glow: '0 0 28px -6px rgba(37, 99, 235, 0.45)',
        'glow-emerald': '0 0 26px -6px rgba(16, 185, 129, 0.5)',
        'glow-rose': '0 0 26px -6px rgba(244, 63, 94, 0.5)',
        panel: '0 10px 30px -12px rgba(15, 23, 42, 0.14)',
      },
      keyframes: {
        'btn-ripple': {
          '0%': { transform: 'scale(0)', opacity: '0.65' },
          '100%': { transform: 'scale(4.2)', opacity: '0' },
        },
        'btn-orbit': {
          '0%': { transform: 'rotate(0deg)' },
          '100%': { transform: 'rotate(360deg)' },
        },
        'btn-orbit-rev': {
          '0%': { transform: 'rotate(360deg)' },
          '100%': { transform: 'rotate(0deg)' },
        },
        'btn-shimmer': {
          '0%': { transform: 'translateX(-120%) skewX(-18deg)' },
          '100%': { transform: 'translateX(260%) skewX(-18deg)' },
        },
        'btn-pop': {
          '0%': { transform: 'scale(0.88)' },
          '50%': { transform: 'scale(1.06)' },
          '100%': { transform: 'scale(1)' },
        },
        'btn-shake': {
          '0%, 100%': { transform: 'translateX(0)' },
          '20%': { transform: 'translateX(-5px)' },
          '40%': { transform: 'translateX(5px)' },
          '60%': { transform: 'translateX(-4px)' },
          '80%': { transform: 'translateX(4px)' },
        },
        'draw-check': {
          '0%': { strokeDashoffset: '24' },
          '100%': { strokeDashoffset: '0' },
        },
        'particle-burst': {
          '0%': { transform: 'translate(0, 0) scale(1)', opacity: '1' },
          '100%': { transform: 'translate(var(--tx), var(--ty)) scale(0)', opacity: '0' },
        },
        'page-in': {
          '0%': { opacity: '0', transform: 'translateY(10px)' },
          '100%': { opacity: '1', transform: 'translateY(0)' },
        },
        'pulse-ring': {
          '0%': { transform: 'scale(0.85)', opacity: '0.8' },
          '100%': { transform: 'scale(1.9)', opacity: '0' },
        },
      },
      animation: {
        'btn-ripple': 'btn-ripple 650ms cubic-bezier(0.22, 1, 0.36, 1) forwards',
        'btn-orbit': 'btn-orbit 700ms linear infinite',
        'btn-orbit-rev': 'btn-orbit-rev 1100ms linear infinite',
        'btn-shimmer': 'btn-shimmer 1100ms ease-in-out infinite',
        'btn-pop': 'btn-pop 420ms cubic-bezier(0.34, 1.56, 0.64, 1)',
        'btn-shake': 'btn-shake 380ms ease-in-out',
        'draw-check': 'draw-check 350ms cubic-bezier(0.65, 0, 0.45, 1) forwards',
        'particle-burst': 'particle-burst 600ms cubic-bezier(0.16, 1, 0.3, 1) forwards',
        'page-in': 'page-in 320ms cubic-bezier(0.22, 1, 0.36, 1)',
        'pulse-ring': 'pulse-ring 1.8s cubic-bezier(0.215, 0.61, 0.355, 1) infinite',
      },
    },
  },
  plugins: [],
};
