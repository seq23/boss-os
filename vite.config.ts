import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";

export default defineConfig({
  plugins: [react()],
  root: "src/client",
  build: {
    outDir: fileURLToPath(new URL("./dist/client", import.meta.url)),
    emptyOutDir: true,
    rollupOptions: {
      // Dot's sign-in page is served by the Worker, so its one script keeps a fixed name.
      input: {
        index: fileURLToPath(new URL("./src/client/index.html", import.meta.url)),
        "bridge-tap": fileURLToPath(new URL("./src/client/boss/bridgeTapPage.ts", import.meta.url)),
      },
      output: { entryFileNames: (chunk) => (chunk.name === "bridge-tap" ? "bridge-tap.js" : "assets/[name]-[hash].js") },
    },
  },
  resolve: {
    alias: {
      "@shared": fileURLToPath(new URL("./src/shared", import.meta.url)),
    },
  },
});
