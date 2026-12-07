/** Colours come from 03_UI_UX_Design_Specification (visual design system). */
export default {
  content: ['./index.html', './src/**/*.{js,jsx}'],
  theme: {
    extend: {
      colors: { navy: '#142A43', action: { DEFAULT: '#2563EB', dark: '#1D4ED8' }, success: '#16A36A', warning: '#F59E0B', danger: '#DC5454', page: '#F3F6FA' },
      fontFamily: { sans: ['Inter', 'ui-sans-serif', 'system-ui', 'Arial', 'sans-serif'] },
    },
  },
  plugins: [],
};
