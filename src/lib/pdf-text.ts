import { PreloadPool } from "./preload-pool"
import { setupPdfWorker } from "./pdf-worker"

export interface ExtractPdfTextOptions {
  onProgress?: (percent: number) => void
  includePageMarkers?: boolean
  signal?: AbortSignal
  maxPages?: number
  maxCharacters?: number
  preserveLayout?: boolean
}

export interface ExtractPdfTextResult {
  pageTexts: string[]
  fullText: string
  truncated: boolean
  pageCount: number
}

interface PdfTextItem {
  str: string
  hasEOL?: boolean
  width?: number
  transform?: number[]
}

const MAX_PDF_BYTES = 150 * 1024 * 1024
const DEFAULT_MAX_CHARACTERS = 2_000_000

export async function extractPdfText(
  file: File,
  options: ExtractPdfTextOptions = {}
): Promise<ExtractPdfTextResult> {
  const {
    onProgress,
    includePageMarkers = false,
    signal,
    maxPages = Number.POSITIVE_INFINITY,
    maxCharacters = DEFAULT_MAX_CHARACTERS,
    preserveLayout = true,
  } = options
  if (file.size === 0) throw new Error("The selected PDF is empty")
  if (file.size > MAX_PDF_BYTES) throw new Error("PDF is too large for safe browser extraction (150 MB maximum)")
  throwIfAborted(signal)
  
  // Dynamic import of heavy PDF.js engine
  const pdfjsLib = await import("pdfjs-dist")
  await setupPdfWorker()
  const arrayBuffer = await file.arrayBuffer()
  throwIfAborted(signal)
  const loadingTask = pdfjsLib.getDocument({
    data: arrayBuffer,
    useSystemFonts: true,
    isEvalSupported: false,
  })
  const pdf = await loadingTask.promise
  const pageTexts: string[] = []
  const pageCount = pdf.numPages
  const pagesToRead = Math.min(pageCount, Math.max(0, Math.floor(maxPages)))
  let characterCount = 0
  let truncated = pagesToRead < pageCount

  try {
    for (let i = 1; i <= pagesToRead; i++) {
      throwIfAborted(signal)
      const page = await pdf.getPage(i)
      try {
        const textContent = await page.getTextContent({ includeMarkedContent: false })
        let text = preserveLayout
          ? textItemsToLines(textContent.items as PdfTextItem[])
          : (textContent.items as PdfTextItem[]).map(item => item.str).filter(Boolean).join(" ")

        const remaining = maxCharacters - characterCount
        if (text.length > remaining) {
          text = text.slice(0, Math.max(0, remaining))
          truncated = true
        }
        pageTexts.push(text)
        characterCount += text.length
        onProgress?.(Math.round((i / pagesToRead) * 100))
        if (characterCount >= maxCharacters) break
      } finally {
        page.cleanup()
      }
    }

    const fullText = includePageMarkers
      ? pageTexts.map((text, idx) => `--- Page ${idx + 1} ---\n${text}`).join("\n\n")
      : pageTexts.join("\n\n")

    return { pageTexts, fullText, truncated, pageCount }
  } finally {
    await pdf.destroy().catch(() => {})
  }
}

export function textItemsToLines(items: PdfTextItem[]): string {
  const positioned = items
    .filter(item => typeof item.str === "string" && item.str.length > 0)
    .map((item, index) => ({
      ...item,
      index,
      x: item.transform?.[4] ?? index,
      y: item.transform?.[5] ?? 0,
      height: Math.abs(item.transform?.[3] ?? item.transform?.[0] ?? 10),
    }))

  const lines: Array<typeof positioned> = []
  for (const item of positioned) {
    const tolerance = Math.max(2, item.height * 0.35)
    let line = lines.find(existing => Math.abs((existing[0]?.y ?? 0) - item.y) <= tolerance)
    if (!line) {
      line = []
      lines.push(line)
    }
    line.push(item)
  }

  lines.sort((a, b) => (b[0]?.y ?? 0) - (a[0]?.y ?? 0))
  return lines.map(line => {
    line.sort((a, b) => a.x - b.x || a.index - b.index)
    let output = ""
    let previousEnd: number | null = null
    for (const item of line) {
      const estimatedCharacterWidth = item.width && item.str.length ? item.width / item.str.length : item.height * 0.45
      const gap = previousEnd === null ? 0 : item.x - previousEnd
      if (output && gap > estimatedCharacterWidth * 0.45 && !/\s$/.test(output) && !/^\s/.test(item.str)) output += " "
      output += item.str
      previousEnd = item.x + (item.width ?? item.str.length * estimatedCharacterWidth)
    }
    return output.trimEnd()
  }).filter(Boolean).join("\n")
}

function throwIfAborted(signal?: AbortSignal) {
  if (signal?.aborted) throw new DOMException("PDF extraction cancelled", "AbortError")
}

/**
 * Pre-warm the PDF.js engine
 */
export function prewarmPdf() {
  PreloadPool.pdf(() => import("pdfjs-dist"))
}
