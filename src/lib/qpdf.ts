export type QpdfMode = "encrypt" | "decrypt"

const MAX_QPDF_FILE_BYTES = 100 * 1024 * 1024

export async function processPdfWithQpdf(
  file: File,
  mode: QpdfMode,
  password: string,
  signal?: AbortSignal,
): Promise<Blob> {
  if (file.size === 0) throw new Error("The selected PDF is empty")
  if (file.size > MAX_QPDF_FILE_BYTES) throw new Error("PDF is too large for safe browser processing (100 MB maximum)")
  if (mode === "encrypt" && !password) throw new Error("Choose a password before encrypting")
  if (signal?.aborted) throw new DOMException("Operation cancelled", "AbortError")

  const worker = new Worker(new URL("@/workers/qpdf.worker.ts", import.meta.url), { type: "module" })
  const id = crypto.randomUUID()

  try {
    const data = await file.arrayBuffer()
    if (signal?.aborted) throw new DOMException("Operation cancelled", "AbortError")

    return await new Promise<Blob>((resolve, reject) => {
      const cleanup = () => {
        signal?.removeEventListener("abort", onAbort)
        worker.terminate()
      }
      const onAbort = () => {
        cleanup()
        reject(new DOMException("Operation cancelled", "AbortError"))
      }

      signal?.addEventListener("abort", onAbort, { once: true })
      worker.onerror = event => {
        cleanup()
        reject(new Error(event.message || "QPDF worker failed to load"))
      }
      worker.onmessage = ({ data: response }: MessageEvent<{ id: string; result?: ArrayBuffer; error?: string }>) => {
        if (response.id !== id) return
        cleanup()
        if (response.error) reject(new Error(normalizeQpdfError(response.error, mode)))
        else if (response.result) resolve(new Blob([response.result], { type: "application/pdf" }))
        else reject(new Error("QPDF returned no document"))
      }

      worker.postMessage({ id, mode, password, data }, [data])
    })
  } catch (error) {
    worker.terminate()
    throw error
  }
}

function normalizeQpdfError(message: string, mode: QpdfMode): string {
  const value = message.toLowerCase()
  if (value.includes("invalid password") || value.includes("incorrect password")) return "Incorrect PDF password"
  if (value.includes("not a pdf") || value.includes("damaged")) return "The file is not a valid PDF or is badly damaged"
  if (value.includes("out of memory")) return "This PDF is too large for the available browser memory"
  return mode === "encrypt" ? `Could not encrypt PDF: ${message}` : `Could not unlock PDF: ${message}`
}
