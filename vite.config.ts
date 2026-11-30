import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

const environment = (
  globalThis as typeof globalThis & {
    process?: { env?: Record<string, string | undefined> };
  }
).process?.env;

export default defineConfig({
  plugins: [react()],
  // GitHub Pages serves production at /MaskForge/ and previews below /dev/.
  // Local development keeps the root base.
  base: environment?.VITE_BASE_PATH ?? "/",
});
