interface ProviderResponse {
  error?: { message?: string }
  candidates?: { content?: { parts?: { text?: string }[] } }[]
  choices?: { message?: { content?: string } }[]
}

export default async function handler(req: any, res: any) {
  if (req.method !== "POST") {
    res.status(405).json({ error: "Method not allowed" })
    return
  }

  const { imageBase64, mimeType, prompt, systemPrompt } = req.body || {}
  if (!imageBase64 || !mimeType || !prompt) {
    res.status(400).json({ error: "Missing required fields" })
    return
  }

  const geminiKey = process.env.GEMINI_API_KEY
  if (!geminiKey) {
    res.status(500).json({ error: "Add a compatible vision key in AI Keys to use AI on this server." })
    return
  }

  try {
    const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(process.env.GEMINI_MODEL || "gemini-3.6-flash")}:generateContent`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": geminiKey
      },
      body: JSON.stringify({
        systemInstruction: systemPrompt ? { parts: [{ text: systemPrompt }] } : undefined,
        contents: [
          {
            role: "user",
            parts: [
              { inlineData: { mimeType, data: imageBase64 } },
              { text: prompt }
            ]
          }
        ]
      })
    })
    if (!response.ok) {
      const err = await response.json().catch(() => ({})) as ProviderResponse
      res.status(response.status).json({ error: err?.error?.message || "Gemini vision request failed" })
      return
    }
    const data = await response.json() as ProviderResponse
    const text = data?.candidates?.[0]?.content?.parts?.[0]?.text
    if (!text || typeof text !== "string") {
      res.status(500).json({ error: "Gemini vision returned empty text" })
      return
    }
    res.status(200).json({ text })
  } catch (error: any) {
    res.status(500).json({ error: error?.message || "AI vision proxy failed" })
  }
}
