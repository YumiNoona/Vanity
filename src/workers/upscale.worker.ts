/// <reference lib="webworker" />

interface UpscaleRequest { bitmap: ImageBitmap; dstW: number; dstH: number }
const scope: DedicatedWorkerGlobalScope = self as unknown as DedicatedWorkerGlobalScope

scope.onmessage = async ({ data }: MessageEvent<UpscaleRequest>) => {
  try {
    const canvas = new OffscreenCanvas(data.dstW, data.dstH)
    const context = canvas.getContext("2d")
    if (!context) throw new Error("Image rendering is unavailable in this browser")
    context.imageSmoothingEnabled = true
    context.imageSmoothingQuality = "high"
    context.drawImage(data.bitmap, 0, 0, data.dstW, data.dstH)
    data.bitmap.close()
    const blob = await canvas.convertToBlob({ type: "image/png" })
    scope.postMessage({ type: "done", blob })
  } catch (error) {
    scope.postMessage({ type: "error", message: error instanceof Error ? error.message : "Upscaling failed" })
  }
}

export {}
