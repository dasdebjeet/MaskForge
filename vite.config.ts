import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, ".", "VITE_");
  // GitHub Pages uses /maskforge/ in production and /maskforge/dev/ for previews.
  // Local development defaults to /; VITE_BASE_PATH can override it in .env.
  return {
    plugins: [react()],
    base: env.VITE_BASE_PATH || "/",
  };
});
