/** @type {import('tailwindcss').Config} */
export default {
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {
      colors: {
        // The theme colour chosen in Settings > Appearance. Values come from CSS variables, so
        // opacity variants such as bg-accent/30 keep working.
        accent: {
          DEFAULT: 'rgb(var(--accent-rgb) / <alpha-value>)',
          dark:    'rgb(var(--accent-dark-rgb) / <alpha-value>)',
          light:   'rgb(var(--accent-light-rgb) / <alpha-value>)',
          soft:    'rgb(var(--accent-soft-rgb) / <alpha-value>)',
          hover:   'rgb(var(--accent-hover-rgb) / <alpha-value>)',
        },
        // Same palette values as the reference stylesheet.
        red: { 50: '#fef2f2', 100: '#ffe2e2', 200: '#ffcaca', 300: '#ffa3a3', 400: '#ff6568', 500: '#fb2c36', 600: '#e40014', 700: '#bf000f', 800: '#9f0712', 900: '#82181a', 950: '#460809' },
        orange: { 50: '#fff7ed', 100: '#ffedd5', 200: '#ffd7a8', 500: '#fe6e00', 600: '#f05100', 700: '#c53c00' },
        amber: { 50: '#fffbeb', 100: '#fef3c6', 200: '#fee685', 300: '#ffd236', 600: '#dd7400', 700: '#b75000', 800: '#953d00', 900: '#7b3306', 950: '#461901' },
        green: { 50: '#f0fdf4', 100: '#dcfce7', 200: '#b9f8cf', 500: '#00c758', 600: '#00a544', 700: '#008138' },
        emerald: { 50: '#ecfdf5', 100: '#d0fae5', 200: '#a4f4cf', 300: '#5ee9b5', 400: '#00d294', 600: '#009767', 700: '#007956', 800: '#005f46', 900: '#004e3b', 950: '#002c22' },
        sky: { 200: '#b8e6fe', 900: '#024a70' },
        blue: { 50: '#eff6ff', 100: '#dbeafe', 200: '#bedbff', 300: '#90c5ff', 400: '#54a2ff', 500: '#3080ff', 600: '#155dfc', 700: '#1447e6', 800: '#193cb8' },
        indigo: { 50: '#eef2ff', 200: '#c7d2ff', 600: '#4f39f6', 700: '#432dd7' },
        violet: { 50: '#f5f3ff', 200: '#ddd6ff', 700: '#7008e7' },
        purple: { 50: '#faf5ff', 600: '#9810fa' },
        rose: { 50: '#fff1f2', 100: '#ffe4e6', 200: '#ffccd3', 300: '#ffa2ae', 400: '#ff667f', 600: '#e70044', 700: '#c20039', 800: '#a30037', 950: '#4d0218' },
        slate: { 100: '#f1f5f9', 200: '#e2e8f0', 400: '#90a1b9', 500: '#62748e', 600: '#45556c', 700: '#314158', 800: '#1d293d', 900: '#0f172b' },
        gray: { 50: '#f9fafb', 100: '#f3f4f6', 200: '#e5e7eb', 300: '#d1d5dc', 400: '#99a1af', 500: '#6a7282', 600: '#4a5565', 700: '#364153', 800: '#1e2939', 900: '#101828', 950: '#030712' },
        zinc: { 50: '#fafafa', 100: '#f4f4f5', 200: '#e4e4e7', 300: '#d4d4d8', 400: '#9f9fa9', 500: '#71717b', 600: '#52525c', 700: '#3f3f46', 800: '#27272a', 900: '#18181b', 950: '#09090b' },
        neutral: { 50: '#fafafa', 100: '#f5f5f5', 200: '#e5e5e5', 300: '#d4d4d4', 600: '#525252', 800: '#262626', 900: '#171717' },
        bgMain:    '#FFFFFF', // white page
        cardBg:    '#FFFFFF',
        brand: {
          black:      '#0A0A0A',
          dark:       '#141414',
          gold:       '#D4AF37',
          goldHover:  '#C5A059',
          goldLight:  '#FBF6E9',
          goldBorder: '#E8D399',
        },
        gold: {
          DEFAULT: '#D4AF37',
          dark:    '#B48811',
          light:   '#FBF6E9',
          border:  '#E8D399',
        },
        maroon: {
          DEFAULT: '#D4AF37', // Remapped to luxury Gold
          dark:    '#0A0A0A', // Remapped to luxury Black
          light:   '#FBF6E9',
        },
        textMain:  '#111111',
        textMuted: '#6B7280',
        borderLight: 'rgba(0,0,0,0.1)', // thin neutral border
      },
      fontFamily: {
        sans:      ['var(--font-app)'],
        serif:     ['"Playfair Display"', 'Georgia', '"Times New Roman"', 'serif'],
        script:    ['"Great Vibes"', 'cursive'],
        dmsans:    ['"DM Sans"', 'sans-serif'],
        'dm-sans': ['"DM Sans"', 'sans-serif'],
        outfit:    ['"Outfit"', 'sans-serif'],
        brand:     ['"Cinzel"', '"DM Sans"', '"Outfit"', '"Noto Sans Tamil"', 'serif'],
        headline:  ['var(--font-app)'],
      },
      boxShadow: {
        soft:   '0 1px 3px rgba(0,0,0,0.05)',
        gold:   '0 4px 20px -2px rgba(212, 175, 55, 0.25)',
      },
      borderRadius: {
        'card': '16px',
        'btn': '10px',
        'input': '10px',
        'table': '12px',
      },
      animation: {
        'float': 'float 4s ease-in-out infinite',
        'floatDelay': 'float 4s ease-in-out 1.5s infinite',
        'slideUp': 'slideUp 0.6s ease forwards',
        'fadeIn': 'fadeIn 0.5s ease forwards',
      },
      keyframes: {
        float: {
          '0%, 100%': { transform: 'translateY(0px)' },
          '50%': { transform: 'translateY(-10px)' },
        },
        slideUp: {
          from: { opacity: '0', transform: 'translateY(30px)' },
          to: { opacity: '1', transform: 'translateY(0)' },
        },
        fadeIn: {
          from: { opacity: '0' },
          to: { opacity: '1' },
        },
      },
    },
  },
  plugins: [],
}
