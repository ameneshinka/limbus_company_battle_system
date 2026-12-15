import { defineConfig } from 'vite';

// GitHub Pages 會把網站放在 /<repo 名稱>/ 底下
export default defineConfig({
  base: '/limbus_company_battle_system/',
  test: {
    include: ['tests/**/*.test.ts'],
  },
});
