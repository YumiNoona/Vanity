import React, { useState } from "react"
import { ToolLayout } from "@/components/layout/ToolLayout"
import { ShieldCheck, Search, Loader2, Globe, AlertCircle, CheckCircle2, Calendar, Lock } from "lucide-react"
import { toast } from "sonner"
import { cn } from "@/lib/utils"

interface SslData {
  host: string
  issuer: string
  validFrom: string
  validTo: string
  daysLeft: number
  isExpired: boolean
}

export function SslChecker() {
  const [domain, setDomain] = useState("")
  const [result, setResult] = useState<SslData | null>(null)
  const [isLoading, setIsLoading] = useState(false)

  const checkSsl = async () => {
    if (!domain) return
    setIsLoading(true)
    setResult(null)

    try {
      const cleanDomain = domain.replace(/https?:\/\//, "").split("/")[0]
      const response = await fetch(`https://api.certspotter.com/v1/issuances?domain=${encodeURIComponent(cleanDomain)}&expand=issuer`)
      if (!response.ok) throw new Error("Certificate lookup unavailable")
      const data = await response.json()
      if (Array.isArray(data) && data.length) {
        const cert = data.filter(item => Number.isFinite(Date.parse(item.not_after)))
          .sort((a, b) => Date.parse(b.not_after) - Date.parse(a.not_after))[0]
        const expiry = new Date(cert.not_after)
        const days = Math.floor((expiry.getTime() - Date.now()) / (1000 * 60 * 60 * 24))
        
        setResult({
          host: cleanDomain,
          issuer: cert.issuer?.name || "Not reported",
          validFrom: new Date(cert.not_before).toLocaleDateString(),
          validTo: expiry.toLocaleDateString(),
          daysLeft: days,
          isExpired: days < 0,

        })
        toast.success("SSL Certificate retrieved")
      } else {
        toast.error("No certificate found for this domain")
      }
    } catch (error) {
      toast.error("Failed to check SSL certificate")
    } finally {
      setIsLoading(false)
    }
  }

  return (
    <ToolLayout
      title="SSL Checker"
      description="View the latest expiry in public certificate records. This does not verify the live connection."
      icon={Lock}
      centered={true}
      maxWidth="max-w-6xl"
    >
      <div className="space-y-8">
        <div className="glass-panel p-8 rounded-3xl border border-white/5 bg-black/20 space-y-6">
           <div className="flex flex-col md:flex-row gap-4">
              <div className="relative flex-1">
                 <Globe className="absolute left-4 top-1/2 -translate-y-1/2 w-5 h-5 text-muted-foreground" />
                 <input 
                    type="text" 
                    value={domain} 
                    onChange={e => setDomain(e.target.value)}
                    onKeyDown={e => e.key === "Enter" && checkSsl()}
                    className="w-full bg-white/5 border border-white/10 rounded-2xl pl-12 pr-4 py-4 text-lg focus:border-primary/50 outline-none transition-all"
                    placeholder="example.com"
                 />
              </div>
              <button 
                 onClick={checkSsl}
                 disabled={isLoading || !domain}
                 className="px-8 py-4 bg-primary text-primary-foreground font-bold rounded-2xl flex items-center justify-center gap-2 hover:scale-[1.02] active:scale-95 transition-all shadow-xl shadow-primary/20 disabled:opacity-50"
              >
                {isLoading ? <Loader2 className="w-5 h-5 animate-spin" /> : <Search className="w-5 h-5" />}
                Analyze Cert
              </button>
           </div>
        </div>

        {result && (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6 animate-in fade-in slide-in-from-bottom-4 duration-500">
             <div className="glass-panel p-6 rounded-2xl border border-white/5 bg-black/20 space-y-4">
                <div className="flex items-center justify-between">
                   <div className="p-2 bg-emerald-500/10 rounded-lg text-emerald-500">
                      <CheckCircle2 className="w-5 h-5" />
                   </div>
                   <span className="text-[10px] font-black uppercase tracking-widest text-emerald-500">{result.isExpired ? "Expired" : "Certificate record"}</span>
                </div>
                <div>
                   <p className="text-[10px] font-black uppercase tracking-widest text-muted-foreground">Domain</p>
                   <p className="text-lg font-bold text-white">{result.host}</p>
                </div>
             </div>

             <div className="glass-panel p-6 rounded-2xl border border-white/5 bg-black/20 space-y-4">
                <div className="flex items-center justify-between">
                   <div className="p-2 bg-blue-500/10 rounded-lg text-blue-500">
                      <Calendar className="w-5 h-5" />
                   </div>
                   <span className={cn(
                     "text-[10px] font-black uppercase tracking-widest",
                     result.daysLeft < 30 ? "text-amber-500" : "text-blue-500"
                   )}>{result.isExpired ? "Expired" : `${result.daysLeft} days left`}</span>
                </div>
                <div>
                   <p className="text-[10px] font-black uppercase tracking-widest text-muted-foreground">Expires On</p>
                   <p className="text-lg font-bold text-white">{result.validTo}</p>
                </div>
             </div>

             <div className="glass-panel p-6 rounded-2xl border border-white/5 bg-black/20 space-y-4">
                <div className="flex items-center justify-between">
                   <div className="p-2 bg-purple-500/10 rounded-lg text-purple-500">
                      <ShieldCheck className="w-5 h-5" />
                   </div>
                   <span className="text-[10px] font-black uppercase tracking-widest text-purple-500">Issued {result.validFrom}</span>
                </div>
                <div>
                   <p className="text-[10px] font-black uppercase tracking-widest text-muted-foreground">Issuer</p>
                   <p className="text-lg font-bold text-white truncate">{result.issuer}</p>
                </div>
             </div>
          </div>
        )}

        {!isLoading && !result && (
          <div className="flex flex-col items-center justify-center py-20 text-muted-foreground space-y-4 opacity-50">
             <AlertCircle className="w-12 h-12" />
             <p className="text-sm">Enter a domain above to check its SSL certificate status.</p>
          </div>
        )}
      </div>
    </ToolLayout>
  )
}
