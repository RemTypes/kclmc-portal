import type { Config } from 'tailwindcss'

const config: Config = {
  content: [
    './pages/**/*.{js,ts,jsx,tsx,mdx}',
    './components/**/*.{js,ts,jsx,tsx,mdx}',
    './app/**/*.{js,ts,jsx,tsx,mdx}',
  ],
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        background: 'var(--background)',
        foreground: 'var(--foreground)',
        kclmc: {
          pineDeep: 'rgb(var(--kclmc-pine-deep-rgb) / <alpha-value>)',
          pine: 'rgb(var(--kclmc-pine-rgb) / <alpha-value>)',
          green: 'rgb(var(--kclmc-green-rgb) / <alpha-value>)',
          forest: 'rgb(var(--kclmc-forest-rgb) / <alpha-value>)',
          moss: 'rgb(var(--kclmc-moss-rgb) / <alpha-value>)',
          gold: 'rgb(var(--kclmc-gold-rgb) / <alpha-value>)',
          goldLight: 'rgb(var(--kclmc-gold-light-rgb) / <alpha-value>)',
          goldDark: 'rgb(var(--kclmc-gold-dark-rgb) / <alpha-value>)',
          chalk: 'rgb(var(--kclmc-chalk-rgb) / <alpha-value>)',
          sandstone: 'rgb(var(--kclmc-sandstone-rgb) / <alpha-value>)',
          slateText: 'rgb(var(--kclmc-slate-text-rgb) / <alpha-value>)',
          darkText: 'rgb(var(--kclmc-dark-text-rgb) / <alpha-value>)',
          crimson: 'rgb(var(--kclmc-crimson-rgb) / <alpha-value>)',
          navy: 'rgb(var(--kclmc-navy-rgb) / <alpha-value>)',
        },
        lube: {
          black: 'rgb(var(--lube-black-rgb) / <alpha-value>)',
          asphalt: 'rgb(var(--lube-asphalt-rgb) / <alpha-value>)',
          chalk: 'rgb(var(--lube-chalk-rgb) / <alpha-value>)',
          electric: 'rgb(var(--lube-electric-rgb) / <alpha-value>)',
          tapeOrange: 'rgb(var(--lube-tape-orange-rgb) / <alpha-value>)',
          tapePink: 'rgb(var(--lube-tape-pink-rgb) / <alpha-value>)',
        },
        whatsapp: {
          DEFAULT: 'rgb(var(--brand-whatsapp-rgb) / <alpha-value>)',
          dark: 'rgb(var(--brand-whatsapp-dark-rgb) / <alpha-value>)',
        },
      },
      fontFamily: {
        heading: ['var(--font-barlow-condensed)', 'sans-serif'],
        sans: ['var(--font-inter)', 'system-ui', 'sans-serif'],
        serif: ['var(--font-bitter)', 'Georgia', 'Cambria', 'serif'],
        mono: ['var(--font-mono)', 'ui-monospace', 'SFMono-Regular', 'Menlo', 'Monaco', 'monospace'],
      },
    },
  },
  plugins: [],
}
export default config
