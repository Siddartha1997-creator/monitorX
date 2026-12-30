import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { VitePWA } from "vite-plugin-pwa";

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      strategies: "injectManifest",
      srcDir: "src",
      filename: "sw.js",
      registerType: "autoUpdate",
      includeAssets: ["thermarex-logo.png", "icon-192.png", "icon-512.png"],
      devOptions: {
        enabled: true,
        type: "module"
      },
      manifest: {
        name: "ThermaRex",
        short_name: "ThermaRex",
        description: "ThermaRex Bridge & Beacon temperature telemetry PWA",
        start_url: "./",
        scope: "./",
        display: "standalone",
        orientation: "any",
        background_color: "#050b0e",
        theme_color: "#050b0e",
        icons: [
          {
            src: "./icon-192.png",
            sizes: "192x192",
            type: "image/png",
            purpose: "any maskable"
          },
          {
            src: "./icon-512.png",
            sizes: "512x512",
            type: "image/png",
            purpose: "any maskable"
          }
        ]
      },
      injectManifest: {
        globPatterns: ["**/*.{js,css,html,ico,png,svg,webmanifest}"]
      }
    })
  ]
});
