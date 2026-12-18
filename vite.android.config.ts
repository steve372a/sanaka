import { resolve } from 'node:path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  base: './',
  publicDir: false,
  resolve: { alias: [{ find: /^\.\/QemuHost$/, replacement: resolve(__dirname, 'src/android/QemuHost.js') }] },
  plugins: [react(), {
    name: 'android-native-display',
    // Local and linked consoles use GuestView. Never gate application startup on a WebCodecs probe.
    transform(code, id) {
      if (id.endsWith('/@novnc/novnc/core/util/browser.js')) {
        return code.replace('supportsWebCodecsH264Decode = await _checkWebCodecsH264DecodeSupport();', '');
      }
    }
  }],
  build: {
    target: 'chrome69', cssTarget: 'chrome110', emptyOutDir: true,
    commonjsOptions: { include: [/node_modules/, /runtime[\\/]/] },
    rollupOptions: { input: resolve(__dirname, 'android.html') }
  }
});
