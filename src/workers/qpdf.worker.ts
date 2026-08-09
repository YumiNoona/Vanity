/// <reference lib="webworker" />

import qpdfSource from "@jspawn/qpdf-wasm/qpdf.js?raw"
import qpdfWasmUrl from "@jspawn/qpdf-wasm/qpdf.wasm?url"
import type { QpdfModule, QpdfModuleOptions } from "@jspawn/qpdf-wasm"

type QpdfMode = "encrypt" | "decrypt"

interface QpdfRequest {
  id: string
  mode: QpdfMode
  password: string
  data: ArrayBuffer
}

interface QpdfResponse {
  id: string
  result?: ArrayBuffer
  error?: string
}

const workerScope: DedicatedWorkerGlobalScope = self as unknown as DedicatedWorkerGlobalScope

type QpdfFactory = (options?: QpdfModuleOptions) => Promise<QpdfModule>

// The package's ESM wrapper relies on an undeclared global `createModule` in
// bundlers. Evaluate the generated Emscripten module in an isolated CommonJS
// scope instead, then retain only its factory. This code runs solely in the
// dedicated worker, away from the application UI and user data.
const createQpdfModule = new Function(
  "exports",
  "module",
  `${qpdfSource}\nreturn module.exports?.Module || module.exports || exports.Module;`,
) as (exports: Record<string, unknown>, module: { exports: unknown }) => QpdfFactory

const qpdfExports: Record<string, unknown> = {}
const qpdfModule = { exports: qpdfExports as unknown }
const qpdfFactory = createQpdfModule(qpdfExports, qpdfModule)

workerScope.onmessage = async ({ data: request }: MessageEvent<QpdfRequest>) => {
  const diagnostics: string[] = []
  try {
    const qpdf = await qpdfFactory({
      noInitialRun: true,
      locateFile: path => path.endsWith(".wasm") ? qpdfWasmUrl : path,
      printErr: message => diagnostics.push(message),
    })

    qpdf.FS.mkdir("/work")
    qpdf.FS.writeFile("/work/input.pdf", new Uint8Array(request.data))

    const args = request.mode === "encrypt"
      ? ["--encrypt", request.password, request.password, "256", "--", "/work/input.pdf", "/work/output.pdf"]
      : [
          ...(request.password ? [`--password=${request.password}`] : []),
          "--decrypt",
          "/work/input.pdf",
          "/work/output.pdf",
        ]

    const exitCode = qpdf.callMain(args)
    // qpdf uses exit code 3 for warnings while still producing a valid output.
    if (exitCode !== 0 && exitCode !== 3) throw new Error(diagnostics.at(-1) || `QPDF exited with code ${exitCode}`)

    const output = qpdf.FS.readFile("/work/output.pdf")
    const result = output.buffer.slice(output.byteOffset, output.byteOffset + output.byteLength) as ArrayBuffer
    const response: QpdfResponse = { id: request.id, result }
    workerScope.postMessage(response, [result])
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error)
    const diagnostic = diagnostics.filter(Boolean).at(-1)
    const response: QpdfResponse = { id: request.id, error: diagnostic || detail || "QPDF processing failed" }
    workerScope.postMessage(response)
  }
}

export {}
