import { defineConfig } from 'vite';

// 游戏入口（index.html → src/main.ts）。包都以源码引用（packages/*、engine/packages/*），开发服务器要能读仓库根下的文件。
export default defineConfig({
  // 相对路径：dist/ 放在静态托管的哪一层目录下都能打开
  base: './',
  server: { port: 5181, strictPort: false, fs: { allow: ['../..'] } },
  preview: { port: 4181, strictPort: false },
  build: { target: 'es2022', chunkSizeWarningLimit: 4000, reportCompressedSize: false },
});
