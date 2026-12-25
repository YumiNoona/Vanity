import { useCallback, useEffect, useRef, useState } from "react"

export function useObjectUrls() {
  const owned = useRef<string[]>([])
  const mounted = useRef(true)
  const [urls, setList] = useState<string[]>([])
  const release = useCallback(() => {
    owned.current.forEach(url => URL.revokeObjectURL(url))
    owned.current = []
  }, [])
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      release()
    }
  }, [release])

  const setUrls = useCallback((files: Blob[]) => {
    if (!mounted.current) return
    release()
    owned.current = files.map(file => URL.createObjectURL(file))
    setList(owned.current)
  }, [release])
  const clear = useCallback(() => setUrls([]), [setUrls])
  const addUrl = useCallback((file: Blob) => {
    if (!mounted.current) return ""
    const url = URL.createObjectURL(file)
    owned.current = [...owned.current, url]
    setList(owned.current)
    return url
  }, [])
  const removeUrl = useCallback((url: string) => {
    if (!owned.current.includes(url)) return
    URL.revokeObjectURL(url)
    owned.current = owned.current.filter(item => item !== url)
    setList(owned.current)
  }, [])
  return { urls, setUrls, addUrl, removeUrl, clear }
}

export function useObjectUrl() {
  const { urls, setUrls, clear } = useObjectUrls()
  const setUrl = useCallback((file: Blob | null) => setUrls(file ? [file] : []), [setUrls])
  return { url: urls.at(0) ?? null, setUrl, clear }
}
