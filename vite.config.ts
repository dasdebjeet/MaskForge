import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  // GitHub Pages serves the production app at /MaskForge/ and previews
  // beneath /MaskForge/dev/. Local development keeps the root base.
  base: process.env.VITE_BASE_PATH ?? "/",
});
