import React, { useEffect, useRef, useState } from "react"
import { DropZone } from "@/components/shared/DropZone"
import { Download, Loader2, Image, X } from "lucide-react"
import { ToolLayout, ToolUploadLayout } from "@/components/layout/ToolLayout"
import { usePremium } from "@/hooks/usePremium"
import { useObjectUrl } from "@/hooks/useObjectUrl"
import { toast } from "sonner"
import { downloadBlob } from "@/lib/canvas"
import { safeImport } from "@/lib/utils/loader"

// Module-level cache for heavy library
let removeBgModule: any = null

export function RemoveBg() {
  const { validateFiles } = usePremium()
  const [file, setFile] = useState<File | null>(null)
  const [isProcessing, setIsProcessing] = useState(false)
  const [progress, setProgress] = useState(0)
  const [resultBlob, setResultBlob] = useState<Blob | null>(null)
  const { url: resultUrl, setUrl: setResultUrl, clear: clearResultUrl } = useObjectUrl()
  const processingTokenRef = useRef(0)
  const mountedRef = useRef(true)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      processingTokenRef.current += 1
    }
  }, [])

  const handleProcess = async (uploadedFiles: File[]) => {
    if (isProcessing) return
    const uploadedFile = uploadedFiles[0]
    if (!uploadedFile || !validateFiles([uploadedFile])) return
    if (!uploadedFile.type.startsWith("image/")) {
      toast.error("Choose a supported image file")
      return
    }
    if (uploadedFile.size > 25 * 1024 * 1024) {
      toast.error("Image is too large for reliable browser processing (25 MB maximum)")
      return
    }

    try {
      const bitmap = await createImageBitmap(uploadedFile)
      const pixels = bitmap.width * bitmap.height
      bitmap.close()
      if (pixels > 40_000_000) throw new Error("Image dimensions are too large (40 megapixels maximum)")
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "The image could not be decoded")
      return
    }

    const token = ++processingTokenRef.current
    setFile(uploadedFile)
    setIsProcessing(true)
    setProgress(5)
    
    // Local scope for memory cleanup
    let blob: Blob | null = null
    
    try {
      // 1. Action-triggered dynamic import with caching
      if (!removeBgModule) {
        setProgress(10) // Show we've started loading engine
        removeBgModule = await safeImport(
          () => import("@imgly/background-removal"),
          "AI background removal engine"
        )
      }
      
      const { removeBackground } = removeBgModule
      
      // 2. Processing with progress
      const removalPromise = removeBackground(uploadedFile, {
        model: "isnet_quint8",
        device: "cpu",
        proxyToWorker: true,
        output: { format: "image/png", quality: 1 },
        progress: (key: string, current: number, total: number) => {
          if (token !== processingTokenRef.current || !mountedRef.current) return
          const ratio = total > 0 ? current / total : 0
          setProgress(Math.max(10, Math.min(75, Math.round(10 + ratio * 65))))
        }
      })
      let timeoutId = 0
      const timeoutPromise = new Promise<never>((_, reject) => {
        timeoutId = window.setTimeout(() => reject(new Error("Background removal timed out. Check your connection and try a smaller image.")), 180_000)
      })
      try {
        blob = await Promise.race([removalPromise, timeoutPromise])
      } finally {
        window.clearTimeout(timeoutId)
      }
      if (token !== processingTokenRef.current || !mountedRef.current) return
      if (!blob) throw new Error("Processing failed to produce result")

      setProgress(100)
      setResultBlob(blob)
      setResultUrl(blob)
      
      toast.success("Background removed!")
      
    } catch (error: unknown) {
      if (token === processingTokenRef.current && mountedRef.current) {
        console.error(error)
        toast.error(error instanceof Error ? error.message : "Failed to remove background. Please try again.")
        setFile(null)
      }
    } finally {
      if (token === processingTokenRef.current && mountedRef.current) setIsProcessing(false)
      // 3. Clean up reference pointers to help GC
      blob = null
    }
  }

  const handleDownload = () => {
    if (!resultBlob) return
    downloadBlob(resultBlob, `vanity-nobg-${file?.name || "image.png"}`)
  }

  const handleStartNew = () => {
    processingTokenRef.current += 1
    setFile(null)
    clearResultUrl()
    setResultBlob(null)
    setProgress(0)
  }

  const handleCancel = () => {
    processingTokenRef.current += 1
    setIsProcessing(false)
    setFile(null)
    setProgress(0)
    toast.info("Processing cancelled. The model may finish releasing memory in the background.")
  }

  if (!file) {
    return (
      <ToolUploadLayout
        title="Remove Background"
        description="Upload an image and instantly remove its background. Powered by AI, perfectly free, and processes entirely in your browser."
        icon={Image}
      >
        <DropZone onDrop={handleProcess} accept={{ "image/*": [] }} />
      </ToolUploadLayout>
    )
  }

  return (
    <ToolLayout
      title="Remove Background"
      description={`File: ${file.name}`}
      icon={Image}
      centered={true}
    >

      <div className="glass-panel p-8 rounded-xl flex flex-col items-center justify-center min-h-[400px] relative overflow-hidden bg-[url('data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSIyMCIgaGVpZ2h0PSIyMCI+Cgo8cmVjdCB3aWR0aD0iMTAiIGhlaWdodD0iMTAiIGZpbGw9IiMzMzMzMzMiLz4KPHJlY3QgeD0iMTAiIHdpZHRoPSIxMCIgaGVpZ2h0PSIxMCIgZmlsbD0iIzIyMjIyMiIvPgo8cmVjdCB5PSIxMCIgd2lkdGg9IjEwIiBoZWlnaHQ9IjEwIiBmaWxsPSIjMjIyMjIyIi8+CjxyZWN0IHg9IjEwIiB5PSIxMCIgd2lkdGg9IjEwIiBoZWlnaHQ9IjEwIiBmaWxsPSIjMzMzMzMzIi8+Cjwvc3ZnPg==')]">
        
        {isProcessing && (
          <div className="absolute inset-0 bg-background/80 backdrop-blur flex flex-col items-center justify-center z-10 transition-opacity">
            <Loader2 className="w-12 h-12 text-primary animate-spin mb-4" />
            <h3 className="text-xl font-bold font-syne animate-pulse text-white">Removing background…</h3>
            <p className="text-sm text-muted-foreground mt-2 max-w-sm text-center px-4">
              The first use can take a little longer. Later images will be faster.
            </p>
            <div className="w-64 h-2 bg-white/10 rounded-full mt-6 overflow-hidden">
              <div className="h-full bg-primary transition-all duration-300" style={{ width: `${progress}%` }} />
            </div>
            <button onClick={handleCancel} className="mt-6 px-5 py-2 rounded-full bg-white/10 hover:bg-white/15 text-xs font-bold flex items-center gap-2">
              <X className="w-4 h-4" /> Cancel
            </button>
          </div>
        )}

      {resultUrl && !isProcessing && (
        <div className="relative w-full max-w-3xl aspect-[4/3] rounded-[3rem] overflow-hidden bg-black/40 shadow-2xl border border-white/5">
          <div className="absolute inset-0 z-10 flex items-center justify-center p-8">
            <img src={resultUrl} alt="Result" className="max-w-full max-h-full object-contain drop-shadow-2xl animate-in fade-in zoom-in-95 duration-700" />
          </div>
        </div>
      )}
      </div>

      {resultUrl && !isProcessing && (
        <div className="space-y-6">
            <div className="flex flex-col sm:flex-row justify-center gap-4 animate-in fade-in slide-in-from-bottom-4 duration-500">
              <button onClick={handleDownload} className="px-8 py-4 text-lg font-bold bg-primary text-primary-foreground hover:bg-primary/90 rounded-full shadow-[0_0_30px_rgba(245,158,11,0.3)] transition-all flex items-center justify-center gap-3 hover:scale-105">
                <Download className="w-6 h-6" /> Export
              </button>
              <button onClick={handleStartNew} className="px-8 py-4 text-lg font-bold bg-white/5 hover:bg-white/10 text-white rounded-full border border-white/10 transition-all">
                Start New
              </button>
            </div>
        </div>
      )}
    </ToolLayout>
  )
}
