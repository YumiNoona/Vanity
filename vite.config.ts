import path from "path"
import { defineConfig } from "vite"
import react from "@vitejs/plugin-react"
import ai from "./api/ai-proxy.ts"
import vision from "./api/ai-vision-proxy.ts"

export default defineConfig({
  plugins: [react(), {
    name: "local-ai-routes",
    configureServer(server) {
      for (const [path, handler] of [["/api/ai-proxy", ai], ["/api/ai-vision-proxy", vision]] as const) {
        server.middlewares.use(path, async (req, res) => {
          res.setHeader("Content-Type", "application/json")
          const response = {
            status(code: number) { res.statusCode = code; return this },
            json(data: unknown) { res.end(JSON.stringify(data)) },
          }
          if (req.method !== "POST" || !req.headers["content-type"]?.startsWith("application/json")) {
            return response.status(400).json({ error: "Expected JSON POST" })
          }
          try {
            let body = ""
            req.setEncoding("utf8")
            for await (const chunk of req) {
              body += chunk
              if (body.length > 4_500_000) return response.status(413).json({ error: "Input too large" })
            }
            await handler({ method: req.method, body: JSON.parse(body) }, response)
          } catch {
            response.status(400).json({ error: "Invalid request" })
          }
        })
      }
    },
  }],
  server: {
    headers: {
      "Cross-Origin-Opener-Policy": "same-origin",
      "Cross-Origin-Embedder-Policy": "require-corp",
    },
    proxy: {
      "/api/proxy": {
        target: "http://localhost:5173",
        bypass: (req, res) => {
          const proxyUrl = new URL(req.url || "", `http://${req.headers.host}`).searchParams.get("url")
          if (!proxyUrl || !res) {
            if (res) {
              res.statusCode = 400
              res.end("Missing url parameter")
            }
            return
          }
          
          fetch(proxyUrl, {
            method: req.method,
            headers: {
              "User-Agent": "Mozilla/5.0 (Vanity Tool Proxy)",
              "Accept": "*/*"
            }
          }).then(async (response) => {
            const headers = new Headers(response.headers);
            headers.set("Access-Control-Allow-Origin", "*");
            res.writeHead(response.status || 200, Object.fromEntries(headers.entries()));
            
            if (response.body) {
              const reader = response.body.getReader();
              let done = false;
              
              while (!done) {
                const { value, done: doneReading } = await reader.read();
                done = doneReading;
                if (value) {
                  res.write(Buffer.from(value));
                }
              }
            }
            
            res.end();
          }).catch((err: any) => {
            res.statusCode = 500;
            res.end(err.message);
          });
        }
      },
    },
  },
  // Keep the FFmpeg module beside its relative worker entry in development.
  optimizeDeps: { exclude: ["@ffmpeg/ffmpeg"] },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
  build: {
    chunkSizeWarningLimit: 1000,
    cssMinify: 'lightningcss',

  },
})
