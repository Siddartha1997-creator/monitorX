import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { VitePWA } from "vite-plugin-pwa";

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: "autoUpdate",
      includeAssets: ["icon.svg", "icon-192.png", "icon-512.png"],
      devOptions: {
        enabled: true
      },
      manifest: {
        name: "MonitorX Radar",
        short_name: "MonitorX",
        description: "Live HLK-LD2450 mmWave people-tracking radar PWA",
        start_url: "./",
        scope: "./",
        display: "standalone",
        orientation: "any",
        background_color: "#050b0e",
        theme_color: "#081418",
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
          },
          {
            src: "./icon.svg",
            sizes: "any",
            type: "image/svg+xml",
            purpose: "any"
          }
        ]
      },
      workbox: {
        globPatterns: ["**/*.{js,css,html,ico,png,svg,webmanifest}"],
        runtimeCaching: [
          {
            urlPattern: /^https:\/\/monitorx\.sgp\.appwrite\.run\/.*/i,
            handler: "NetworkOnly"
          },
          {
            urlPattern: /^https:\/\/sgp\.cloud\.appwrite\.io\/.*/i,
            handler: "NetworkOnly"
          }
        ]
      }
    })
  ]
});
