import React, { useState, useCallback } from "react"
import { DropZone } from "@/components/shared/DropZone"
import { Type, Download, AlertTriangle, CheckCircle, Search, RefreshCw, XCircle } from "lucide-react"
import { ToolLayout, ToolUploadLayout } from "@/components/layout/ToolLayout"
import { toast } from "sonner"
import { downloadBlob } from "@/lib/canvas/export"

export interface PdfFont {
  id: string
  name: string
  type: string
  isEmbedded: boolean
  extension: string
  rawBuffer?: Uint8Array
}

export function PdfFontExtractor() {
  const [file, setFile] = useState<File | null>(null)
  const [isProcessing, setIsProcessing] = useState(false)
  const [fonts, setFonts] = useState<PdfFont[]>([])
  const [progress, setProgress] = useState(0)


  const handleDrop = async (files: File[]) => {
    const uploadedFile = files[0]
    if (!uploadedFile) return
    setFile(uploadedFile)
    setFonts([])
    processPdf(uploadedFile)
  }

  const processPdf = useCallback(async (pdfFile: File) => {
    setIsProcessing(true)
    setProgress(0)
    
    try {
      const { PDFDocument, PDFName, PDFDict, PDFRawStream, decodePDFRawStream } = await import("pdf-lib")
      const doc = await PDFDocument.load(await pdfFile.arrayBuffer())
      const foundFonts = new Map<string, PdfFont>()
      const name = (dict: import("pdf-lib").PDFDict, key: string) =>
        dict.lookupMaybe(PDFName.of(key), PDFName)?.decodeText()
      for (const [ref, dict] of doc.context.enumerateIndirectObjects()) {
        if (!(dict instanceof PDFDict) || name(dict, "Type") !== "Font") continue
        const type = name(dict, "Subtype") || "Unknown"
        // A Type0 wrapper points to a descendant font with the actual descriptor.
        if (type === "Type0" && dict.has(PDFName.of("DescendantFonts"))) continue
        const raw = name(dict, "BaseFont") || name(dict, "Name") || "Unnamed"
        const descriptor = dict.lookupMaybe(PDFName.of("FontDescriptor"), PDFDict)
        let rawBuffer: Uint8Array | undefined
        let extension = "bin"
        for (const key of ["FontFile2", "FontFile3", "FontFile"]) {
          const stream = descriptor?.lookup(PDFName.of(key))
          if (!(stream instanceof PDFRawStream)) continue
          const subtype = name(stream.dict, "Subtype")
          extension = key === "FontFile2" ? "ttf" : subtype === "OpenType" ? "otf" : subtype?.includes("Type0C") || subtype === "Type1C" ? "cff" : "bin"
          try { rawBuffer = decodePDFRawStream(stream).decode() } catch { /* Unsupported compression */ }
          break
        }
        foundFonts.set(ref.toString(), {
          id: ref.toString(), name: raw.replace(/^[A-Z]{6}\+/, ""), type,
          isEmbedded: Boolean(rawBuffer?.length), rawBuffer, extension
        })
      }
      setProgress(100)
      setFonts(Array.from(foundFonts.values()))
      if (foundFonts.size === 0) {
        toast.info("No text-based fonts found in this document.")
      } else {
        toast.success(`Discovered ${foundFonts.size} fonts!`)
      }

    } catch (error) {
      console.error(error)
      toast.error("Failed to parse PDF metadata.")
    } finally {
      setIsProcessing(false)
    }
  }, [])

  const handleDownload = (font: PdfFont) => {
    if (!font.isEmbedded || !font.rawBuffer) {
       toast.error("Cannot extract binary payload. Font is not cleanly embedded.")
       return
    }

    downloadBlob(new Blob([new Uint8Array(font.rawBuffer)], { type: "application/octet-stream" }),
      `${font.name.replace(/\s+/g, "_")}.${font.extension}`)
  }

  if (!file) {
    return (
      <ToolUploadLayout title="PDF Font Extractor" description="Analyze PDF structures to determine font names, matrix typings, and embedded binary states." icon={Type}>
        <DropZone onDrop={handleDrop} accept={{ "application/pdf": [".pdf"] }} label="Drop PDF here" />
      </ToolUploadLayout>
    )
  }

  return (
    <ToolLayout title="PDF Font Extractor" description={file.name} icon={Search} centered={true} maxWidth="max-w-6xl">

      <div className="glass-panel rounded-3xl overflow-hidden border-amber-500/10 shadow-2xl">
         {isProcessing ? (
            <div className="w-full h-[400px] flex flex-col items-center justify-center bg-black/40">
               <RefreshCw className="w-10 h-10 animate-spin text-amber-500 mb-4" />
               <p className="font-mono text-sm text-white font-bold">Scanning PDF dictionaries...</p>
               <div className="w-64 h-1 bg-white/10 rounded-full overflow-hidden mt-4">
                  <div className="h-full bg-amber-500 transition-all" style={{ width: `${progress}%` }} />
               </div>
            </div>
         ) : (
            <>
               <div className="p-6 bg-amber-500/5 border-b border-white/5 flex items-start gap-4">
                  <AlertTriangle className="w-5 h-5 text-amber-500 flex-shrink-0 mt-0.5" />
                  <div className="text-sm text-amger-100/80 leading-relaxed">
                     <span className="font-bold text-amber-400 block mb-1">Extraction Constraints</span>
                     This payload analyzer maps the internal AST nodes of the PDF reliably. However, embedded binary buffers are frequently specifically <strong className="text-white decoration-amber-500/50 underline underline-offset-2">subsetted</strong> by the original author (missing characters). Complete clean payloads are only exportable if the entire stream was attached at creation.
                  </div>
               </div>

               {fonts.length > 0 ? (
                 <div className="w-full overflow-x-auto custom-scrollbar">
                    <table className="w-full text-left border-collapse">
                       <thead>
                          <tr className="bg-black/60 text-xs uppercase tracking-widest text-muted-foreground">
                             <th className="px-6 py-4 font-bold border-b border-white/5">Font Name</th>
                             <th className="px-6 py-4 font-bold border-b border-white/5">Subtype</th>
                             <th className="px-6 py-4 font-bold border-b border-white/5">State</th>
                             <th className="px-6 py-4 font-bold border-b border-white/5 text-right flex-shrink-0">Action</th>
                          </tr>
                       </thead>
                       <tbody className="divide-y divide-white/5">
                          {fonts.map((font) => (
                             <tr key={font.id} className="hover:bg-white/[0.02] transition-colors">
                                <td className="px-6 py-4">
                                   <div className="font-bold text-white mb-1">{font.name}</div>
                                   <div className="text-[10px] font-mono text-muted-foreground">ID: {font.id}</div>
                                </td>
                                <td className="px-6 py-4">
                                   <span className="px-2 py-1 bg-amber-500/10 text-amber-400 text-[10px] uppercase font-bold tracking-widest rounded border border-amber-500/20">
                                      {font.type}
                                   </span>
                                </td>
                                <td className="px-6 py-4">
                                   {font.isEmbedded ? (
                                      <div className="flex items-center gap-2 text-xs font-bold text-emerald-400">
                                         <CheckCircle className="w-4 h-4" /> Embedded
                                      </div>
                                   ) : (
                                      <div className="flex items-center gap-2 text-xs font-bold text-muted-foreground">
                                         <XCircle className="w-4 h-4" /> Referenced (System)
                                      </div>
                                   )}
                                </td>
                                <td className="px-6 py-4 text-right">
                                   {font.isEmbedded && font.rawBuffer ? (
                                      <button 
                                        onClick={() => handleDownload(font)}
                                        className="inline-flex items-center justify-center gap-2 px-4 py-2 bg-amber-500 text-black font-bold text-xs rounded-lg hover:bg-amber-400 transition-colors shadow-[0_0_15px_rgba(245,158,11,0.3)]"
                                      >
                                        <Download className="w-3 h-3" /> Binary
                                      </button>
                                   ) : (
                                      <span className="text-[10px] uppercase tracking-widest font-bold text-muted-foreground/50 italic mr-4">
                                         Unavailable
                                      </span>
                                   )}
                                </td>
                             </tr>
                          ))}
                       </tbody>
                    </table>
                 </div>
               ) : (
                 <div className="w-full h-[300px] flex flex-col items-center justify-center bg-black/40 text-muted-foreground/50">
                    <Type className="w-12 h-12 mb-4 opacity-50" />
                    <p className="font-mono text-sm">No fonts discovered.</p>
                 </div>
               )}
            </>
         )}
      </div>
    </ToolLayout>
  )
}
