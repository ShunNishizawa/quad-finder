import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Tauri向け設定（ポート固定、src-tauriは監視しない）
export default defineConfig({
  plugins: [react()],
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    watch: { ignored: ['**/src-tauri/**'] },
  },
});
