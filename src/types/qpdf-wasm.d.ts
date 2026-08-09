declare module "@jspawn/qpdf-wasm" {
  interface QpdfFileSystem {
    mkdir(path: string): void
    writeFile(path: string, data: Uint8Array): void
    readFile(path: string): Uint8Array
    unlink(path: string): void
  }

  export interface QpdfModule {
    FS: QpdfFileSystem
    callMain(args: string[]): number
  }

  export interface QpdfModuleOptions {
    locateFile?: (path: string) => string
    print?: (message: string) => void
    printErr?: (message: string) => void
    noInitialRun?: boolean
  }

  export default function createQpdfModule(options?: QpdfModuleOptions): Promise<QpdfModule>
}

declare module "@jspawn/qpdf-wasm/qpdf.js?raw" {
  const source: string
  export default source
}

declare module "@jspawn/qpdf-wasm/qpdf.wasm?url" {
  const url: string
  export default url
}
