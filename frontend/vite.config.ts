import { defineConfig } from "vite";
const target = "http://127.0.0.1:3000";
const proxy = Object.fromEntries(
  ["/auth/", "/api/", "/health"].map((path) => [path, { target }]),
);
export default defineConfig({
  server: { host: "0.0.0.0", port: 5173, strictPort: true, proxy },
  preview: { host: "0.0.0.0", port: 5173, strictPort: true, proxy },
});
