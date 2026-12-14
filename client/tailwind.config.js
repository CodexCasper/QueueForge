/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,jsx}'],
  theme: {
    extend: {
      colors: {
        obsidian: '#050811', card: '#0D1322', card2: '#121A2E', line: '#1E293B',
        mut: '#93A0BA', dim: '#5E6B87',
        ok: '#10B981', run: '#06B6D4', info: '#3B82F6', wait: '#F59E0B', bad: '#F43F5E', vio: '#A78BFA',
      },
      fontFamily: {
        sans: ['Inter', 'Plus Jakarta Sans', 'system-ui', 'sans-serif'],
        display: ['"Plus Jakarta Sans"', 'Inter', 'system-ui', 'sans-serif'],
        mono: ['"JetBrains Mono"', 'ui-monospace', 'SFMono-Regular', 'Menlo', 'monospace'],
      },
      keyframes: {
        gridmove: { from: { backgroundPosition: '0 0' }, to: { backgroundPosition: '0 48px' } },
        pulseRing: { '0%': { boxShadow: '0 0 0 0 currentColor' }, '70%': { boxShadow: '0 0 0 7px transparent' }, '100%': { boxShadow: '0 0 0 0 transparent' } },
        shimmer: { to: { backgroundPosition: '-200% 0' } },
        dash: { to: { strokeDashoffset: '-26' } },
      },
      animation: {
        gridmove: 'gridmove 2.4s linear infinite',
        pulseRing: 'pulseRing 1.8s infinite',
        shimmer: 'shimmer 1.3s infinite',
        dash: 'dash 1.1s linear infinite',
      },
    },
  },
  plugins: [],
}
