import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  base: "/space_sounds_playground/",
  plugins: [react()]
});
