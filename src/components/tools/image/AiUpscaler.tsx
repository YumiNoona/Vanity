import React, { useState, useRef, useEffect } from "react"
import { DropZone } from "@/components/shared/DropZone"
import { Download, Maximize2 } from "lucide-react"
import { ToolLayout, ToolUploadLayout } from "@/components/layout/ToolLayout"
import { PillToggle } from "@/components/shared/PillToggle"
import { usePremium } from "@/hooks/usePremium"
import { useObjectUrl } from "@/hooks/useObjectUrl"
import { toast } from "sonner"
import { downloadBlob } from "@/lib/canvas"

export function AiUpscaler() {
  const { validateFiles } = usePremium()
  const [file, setFile] = useState<File | null>(null)
  const [scale, setScale] = useState(2)
  const [isProcessing, setIsProcessing] = useState(false)
  const [progress, setProgress] = useState(0)
  const [resultBlob, setResultBlob] = useState<Blob | null>(null)
  const { url: resultUrl, setUrl: setResultUrl, clear: clearResultUrl } = useObjectUrl()
  const [originalDims, setOriginalDims] = useState<{ w: number; h: number } | null>(null)
  const isMountedRef = useRef(true)
  const jobIdRef = useRef(0)
  const workerRef = useRef<Worker | null>(null)

  useEffect(() => {
    isMountedRef.current = true
    return () => {
      isMountedRef.current = false
      workerRef.current?.terminate()
    }
  }, [])

  const handleProcess = async (files: File[]) => {
    const uploadedFile = files[0]
    if (!uploadedFile || !validateFiles([uploadedFile])) return

    setFile(uploadedFile)
    setIsProcessing(true)
    setProgress(0)
    clearResultUrl()
    setResultBlob(null)

    const jobId = ++jobIdRef.current

    try {
      const bitmap = await createImageBitmap(uploadedFile)

      if (jobId !== jobIdRef.current || !isMountedRef.current) return

      const srcW = bitmap.width
      const srcH = bitmap.height
      setOriginalDims({ w: srcW, h: srcH })

      const dstW = srcW * scale
      const dstH = srcH * scale
      if (dstW * dstH > 50_000_000) {
        bitmap.close()
        throw new Error("The selected scale would exceed the safe 50 megapixel output limit")
      }
      setProgress(20)

      const blob = await new Promise<Blob>((resolve, reject) => {
        const worker = new Worker(new URL("@/workers/upscale.worker.ts", import.meta.url), { type: 'module' });
        workerRef.current = worker
        const timeout = window.setTimeout(() => {
          worker.terminate()
          workerRef.current = null
          reject(new Error("Upscaling timed out. Try a smaller image or lower scale."))
        }, 90_000)
        
        worker.onmessage = (e) => {
          window.clearTimeout(timeout)
          worker.terminate()
          workerRef.current = null
          if (e.data.type === 'done') {
             resolve(e.data.blob)
          } else {
             reject(new Error(e.data.message || "Upscaling failed"))
          }
        }
        
        worker.onerror = (err) => {
          window.clearTimeout(timeout)
          worker.terminate()
          workerRef.current = null
          reject(err)
        }
        setProgress(60)
        worker.postMessage({ bitmap, dstW, dstH }, [bitmap])
      })

      if (jobId !== jobIdRef.current || !isMountedRef.current) return

      if (jobId !== jobIdRef.current || !isMountedRef.current) return

      setResultBlob(blob)
      setResultUrl(blob)
      setProgress(100)
      toast.success(`Image upscaled to ${dstW}×${dstH}!`)
    } catch (error: any) {
      console.error("Upscale error:", error)
      if (jobId === jobIdRef.current) {
        toast.error(`Upscale failed: ${error.message || "Unknown error"}`)
      }
    } finally {
      if (jobId === jobIdRef.current) {
        setIsProcessing(false)
      }
    }
  }

  const handleDownload = () => {
    if (!resultBlob) return
    downloadBlob(resultBlob, `vanity-upscaled-${scale}x-${file?.name || "image.png"}`)
  }

  const handleStartNew = () => {
    jobIdRef.current += 1
    workerRef.current?.terminate()
    workerRef.current = null
    setFile(null)
    clearResultUrl()
    setResultBlob(null)
    setProgress(0)
    setOriginalDims(null)
  }

  if (!file) {
    return (
      <ToolUploadLayout
        title="Image Upscaler"
        description="Increase image resolution by 2× or 4× with fast, high-quality resizing."
        icon={Maximize2}
      >
        <div className="mb-8 flex justify-center">
          <PillToggle
            activeId={scale.toString()}
            onChange={(id) => setScale(parseInt(id))}
            options={[
              { id: "2", label: "2X Scale" },
              { id: "4", label: "4X Scale" }
            ]}
          />
        </div>
        <DropZone onDrop={handleProcess} accept={{ "image/*": [] }} />
      </ToolUploadLayout>
    )
  }

  return (
    <ToolLayout
      title="Image Upscaler"
      description={`Processing: ${file.name}`}
      icon={Maximize2}
      centered={true}
    >
      <div className="glass-panel p-8 rounded-xl flex flex-col items-center justify-center min-h-[450px] relative overflow-hidden">
        {isProcessing && (
          <div className="absolute inset-0 bg-[#030303]/90 backdrop-blur-xl z-20 flex flex-col items-center justify-center animate-in fade-in duration-500">
             <div className="w-full max-w-md px-8 space-y-8 text-center">
                <div className="relative inline-block">
                   <div className="w-24 h-24 rounded-full border-4 border-white/5 border-t-primary animate-spin" />
                   <div className="absolute inset-0 flex items-center justify-center">
                      <span className="text-xl font-black font-mono text-primary">{progress}%</span>
                   </div>
                </div>
                
                <div className="space-y-2">
                   <h3 className="text-2xl font-bold font-syne mt-6 animate-pulse">Upscaling image…</h3>
                   <p className="text-xs text-muted-foreground uppercase tracking-[0.2em] font-medium">
                     {scale}x Scale • {originalDims ? `${originalDims.w * scale}×${originalDims.h * scale}px` : "Calculating..."}
                   </p>
                </div>

                <div className="relative h-1 w-full bg-white/5 rounded-full overflow-hidden border border-white/5">
                   <div 
                     className="absolute inset-y-0 left-0 bg-gradient-to-r from-primary to-orange-400 transition-all duration-500 ease-out shadow-[0_0_15px_rgba(245,158,11,0.5)]" 
                     style={{ width: `${progress}%` }}
                   />
                </div>
                
             </div>
          </div>
        )}

        {resultUrl && !isProcessing && (
          <div className="text-center space-y-6 animate-in zoom-in-95">
            <div className="relative inline-block">
               <img src={resultUrl} alt="Result" className="max-h-[300px] rounded shadow-2xl border border-white/10" />
               <div className="absolute top-2 right-2 bg-primary px-2 py-1 rounded text-[10px] font-bold">{scale}X UPSCALED</div>
            </div>
            
            {originalDims && (
              <p className="text-xs text-muted-foreground">
                {originalDims.w}×{originalDims.h} → <span className="text-primary font-bold">{originalDims.w * scale}×{originalDims.h * scale}</span>
              </p>
            )}

            <div className="flex flex-col sm:flex-row items-center gap-4 justify-center">
              <button 
                onClick={handleDownload}
                className="px-12 py-4 bg-primary text-primary-foreground font-bold rounded-full shadow-[0_0_30px_rgba(var(--primary),0.3)] hover:scale-105 transition-all flex items-center justify-center gap-2"
              >
                <Download className="w-5 h-5" /> Export {scale}x Result
              </button>
              <button 
                onClick={handleStartNew}
                className="px-12 py-4 bg-white/5 text-white font-bold rounded-full hover:bg-white/10 transition-all"
              >
                Start New
              </button>
            </div>
          </div>
        )}
      </div>
    </ToolLayout>
  )
}
