import { chromium } from "playwright-core"
import { preview } from "vite"
import { PDFDocument } from "pdf-lib"
import fs from "node:fs/promises"
import assert from "node:assert/strict"
import JSZip from "jszip"

const server = process.env.TEST_URL
  ? null
  : await preview({ configFile: false, preview: { host: "127.0.0.1", port: 0 } })
const baseURL = process.env.TEST_URL || "http://127.0.0.1:" + server.httpServer.address().port
const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || "chrome" })
const context = await browser.newContext({ baseURL, acceptDownloads: true })
context.setDefaultTimeout(12000)
const source = await fs.readFile("src/config/tools.ts", "utf8")
const featured = new Set(
  source
    .split("PUBLIC_TOOL_IDS = new Set([")[1]
    .split("])")[0]
    .match(/"[^"]+"/g),
)
const paths = [...source.matchAll(/id: ("[^"]+"), title: .*?path: "\/tools\/([^"]+)"/g)]
  .filter((x) => !featured.has(x[1]))
  .map((x) => x[2])
assert.equal(paths.length, 55)
const mediaPaths = [
  "image/remove-bg",
  "image/ocr",
  "video/compress",
  "video/audio-studio",
  "video/trimmer",
  "video/to-gif",
]
const queue = [...paths, ...mediaPaths].filter((x) => new RegExp(process.env.ONLY || ".").test(x))
const failures = []
const doc = await PDFDocument.create()
for (const label of ["Alpha", "Beta"]) doc.addPage([320, 240]).drawText(label, { x: 35, y: 130 })
const pdf = { name: "example.pdf", mimeType: "application/pdf", buffer: Buffer.from(await doc.save()) }
const gen = await context.newPage()
const images = await Promise.all(
  ["red", "blue"].map(async (color) => ({
    name: color + ".png",
    mimeType: "image/png",
    buffer: Buffer.from(
      await gen.evaluate((c) => {
        const cv = document.createElement("canvas")
        cv.width = 320
        cv.height = 240
        const ctx = cv.getContext("2d")
        ctx.fillStyle = c
        ctx.fillRect(0, 0, 320, 240)
        ctx.fillStyle = "white"
        ctx.font = "36px Arial"
        ctx.fillText("Example", 60, 110)
        return cv.toDataURL().split(",")[1]
      }, color),
      "base64",
    ),
  })),
)
await gen.close()
await context.route("**/*", (r) => (new URL(r.request().url()).origin === baseURL ? r.continue() : r.abort()))
async function exercise(path, p) {
  const m = p.locator("main"),
    btn = (name) => m.getByRole("button", { name }).first(),
    ta = m.locator("textarea"),
    inputs = m.locator("input:visible")
  const upload = (f, n = 0) => m.locator("input[type=file]").nth(n).setInputFiles(f)
  if (path === "finance/currency") await p.route("https://open.er-api.com/**", (r) => r.abort())
  await p.goto("/tools/" + path, { waitUntil: "domcontentloaded", timeout: 25000 })
  await m.waitFor()
  const click = (name) => btn(name).click()
  const output = async (pattern, el = m) => el.getByText(pattern).first().waitFor()
  const getFile = async (name = /export/i) => {
    const [file] = await Promise.all([
      p.waitForEvent("download"),
      (typeof name === "object" && name.click ? name : btn(name)).click(),
    ])
    const bytes = await fs.readFile(await file.path())
    assert.ok(bytes.length > 0)
    return bytes
  }
  const drag = async (el) => {
    await el.scrollIntoViewIfNeeded()
    const { x, y, width, height } = await el.boundingBox()
    await p.mouse.move(x + width * 0.27, y + height * 0.31)
    await p.mouse.down()
    await p.mouse.move(x + width * 0.65, y + height * 0.52, { steps: 8 })
    await p.mouse.up()
  }
  const tool = path.split("/")[1]
  if (["image/ocr", "image/remove-bg"].includes(path)) {
    p.setDefaultTimeout(80000)
    await p.route(
      /^https:\/\/(staticimgly\.com|cdn\.jsdelivr\.net|unpkg\.com|tessdata\.projectnaptha\.com)\//,
      (r) => (r.request().method() === "GET" ? r.continue() : r.abort()),
    )
    const buffer = Buffer.from(
      await p.evaluate(() => {
        const cv = document.createElement("canvas")
        cv.width = 480
        cv.height = 180
        const x = cv.getContext("2d")
        x.fillStyle = "white"
        x.fillRect(0, 0, 480, 180)
        x.fillStyle = "black"
        x.font = "54px Arial"
        x.fillText("VANITY TEST", 50, 100)
        return cv.toDataURL().split(",")[1]
      }),
      "base64",
    )
    await upload({ ...images[0], buffer })
    const bytes = await getFile(/export|\.txt/i)
    if (tool === "ocr") assert.match(bytes.toString(), /VANITY TEST/)
    else assert.equal(bytes.toString("ascii", 1, 4), "PNG")
    return
  }
  if (path.startsWith("image/")) {
    if (tool === "pixel-mosaic") {
      await upload(images[1])
      await upload(images[0], 1)
      await click(/^64$/)
      await click(/start genetic/i)
    } else await upload(["gif-maker", "collage"].includes(tool) ? images : images[0])
    switch (tool) {
      case "slider": {
        await upload(images[1])
        await drag(m.locator(".cursor-col-resize"))
        const clip = await m.locator("img[style*=clip]").evaluate((el) => el.style.clipPath)
        assert.match(clip, /3[45]/)
        return
      }
      case "censor":
      case "object-eraser":
        await drag(m.locator("canvas").last())
        if (tool === "object-eraser") await click(/erase selection/i)
        else await output(/reset all \(1\)/i)
        break
      case "sprite-slicer": {
        await inputs.nth(0).fill("2")
        await inputs.nth(1).fill("2")
        await click(/slice frames/i)
        await click(/export zip/i)
        const zip = await JSZip.loadAsync(await getFile(m.getByRole("link", { name: /download zip/i })))
        assert.equal(Object.keys(zip.files).length, 4)
        return
      }
      case "gif-maker":
        await click(/create gif/i)
        break
      case "pixel-art":
        await click(/game boy/i)
        break
      case "color-blind":
        await click(/achromatopsia/i)
        break
      case "collage":
        await click(/h-split/i)
        break
      case "meme":
        await click(/add text layer/i)
        break
      case "effects":
      case "noise":
      case "sketch":
      case "ascii":
        await inputs.first().press("ArrowRight")
        break
    }
    const bytes = await getFile(tool === "gif-maker" ? m.locator("a[download]").first() : /export|download/i)
    if (tool === "collage") {
      const colors = await p.evaluate(async (bytes) => {
        const image = await createImageBitmap(new Blob([new Uint8Array(bytes)]))
        const ctx = new OffscreenCanvas(image.width, image.height).getContext("2d")
        ctx.drawImage(image, 0, 0)
        return [0.15, 0.65].map((y) =>
          Array.from(ctx.getImageData(image.width / 2, image.height * y, 1, 1).data),
        )
      }, Array.from(bytes))
      assert.deepEqual(colors, [
        [255, 0, 0, 255],
        [0, 0, 255, 255],
      ])
    }
    if (tool === "ascii") assert.ok(bytes.toString().split("\n").length > 2)
    else if (tool === "gif-maker") assert.equal(bytes.toString("ascii", 0, 3), "GIF")
    else
      assert.ok(
        await p.evaluate(async (a) => {
          const image = await createImageBitmap(new Blob([new Uint8Array(a)]))
          return image.width > 0 && image.height > 0
        }, Array.from(bytes)),
      )
    return
  }
  if (path.startsWith("pdf/")) {
    let input = pdf
    if (tool === "fonts") {
      const fontDoc = await PDFDocument.load(pdf.buffer)
      const ctx = fontDoc.context
      const stream = ctx.register(ctx.flateStream(Uint8Array.of(0, 1, 2, 3, 4)))
      const descriptor = ctx.register(
        ctx.obj({ Type: "FontDescriptor", FontName: "TestFont", FontFile2: stream }),
      )
      const ref = ctx.register(
        ctx.obj({ Type: "Font", Subtype: "TrueType", BaseFont: "TestFont", FontDescriptor: descriptor }),
      )
      fontDoc.getPage(0).node.newFontDictionary("TestFont", ref)
      input = { ...pdf, buffer: Buffer.from(await fontDoc.save()) }
    }
    if (tool === "flatten") {
      const formDoc = await PDFDocument.load(pdf.buffer)
      const field = formDoc.getForm().createTextField("Comment")
      field.addToPage(formDoc.getPage(0), { x: 10, y: 15, width: 90, height: 25 })
      field.setText("Vanity")
      input = { ...pdf, buffer: Buffer.from(await formDoc.save()) }
    }
    await upload(input)
    switch (tool) {
      case "editor":
        await click(/^pen$/i)
        await drag(m.locator("canvas").last())
        await click(/export annotated/i)
        break
      case "flatten":
        await click(/flatten all/i)
        break
      case "crop":
        await inputs.first().fill("10")
        await click(/apply crop/i)
        break
      case "n-up":
        await click(/^2-up/i)
        await click(/generate layout/i)
        break
      case "fonts":
        await output(/helvetica/i)
        await output(/TestFont/i)
        assert.deepEqual(await getFile(/binary/i), Buffer.from([0, 1, 2, 3, 4]))
        return
    }
    const result = await PDFDocument.load(await getFile(/^export$/i))
    assert.equal(result.getPageCount(), tool === "n-up" ? 1 : 2)
    if (tool === "flatten") assert.equal(result.getForm().getFields().length, 0)
    if (tool === "crop")
      assert.ok(result.getPage(0).getCropBox().width < 320 || result.getPage(0).getCropBox().height < 240)
    if (tool === "editor") assert.ok((await result.save()).length > pdf.buffer.length)
    return
  }
  if (path.startsWith("ai/")) {
    const replies = {
      resume: { score: 90, strengths: ["Sample output"], weaknesses: ["Layout"], suggestions: ["Revise"] },
      caption: ["Sample output", "More", "Third"],
      "font-match": [{ name: "Sample output", confidence: 95, characteristics: "Sans" }],
      "explain-ui": { summary: "Sample output", hierarchy: ["Title"], interactivity: ["Link"] },
    }
    let requested = false
    await p.route("**/api/ai*proxy", (r) => {
      requested = true
      return r.fulfill({ json: { text: replies[tool] ? JSON.stringify(replies[tool]) : "Sample output" } })
    })
    await upload(tool === "resume" ? pdf : images[0])
    await click(/generate|begin comprehensive|analyze font|deconstruct/i)
    if (tool === "screenshot-to-code")
      await m
        .frameLocator("iframe")
        .getByText(/Sample output/)
        .waitFor()
    else await output(/Sample output/i)
    assert.ok(requested)
    return
  }
  if (path.startsWith("video/")) {
    p.setDefaultTimeout(45000)
    await p.route("https://unpkg.com/@ffmpeg/**", (r) =>
      r.request().method() === "GET" ? r.continue() : r.abort(),
    )
    if (tool === "waveform" || tool === "audio-studio") {
      const wav = Buffer.alloc(32044)
      wav.write("RIFF")
      wav.writeUInt32LE(32036, 4)
      wav.write("WAVEfmt ", 8)
      wav.writeUInt32LE(16, 16)
      wav.writeUInt16LE(1, 20)
      wav.writeUInt16LE(1, 22)
      wav.writeUInt32LE(16000, 24)
      wav.writeUInt32LE(32000, 28)
      wav.writeUInt16LE(2, 32)
      wav.writeUInt16LE(16, 34)
      wav.write("data", 36)
      wav.writeUInt32LE(32000, 40)

      await upload({ name: "silence.wav", mimeType: "audio/wav", buffer: wav })
      if (tool === "audio-studio") {
        await click(/start processing/i)
        assert.equal((await getFile(/download result/i)).toString("ascii", 0, 3), "ID3")
        return
      }
      await click(/trim segment/i)
      assert.equal((await getFile(m.locator("a[download]").first())).toString("ascii", 0, 4), "RIFF")
      return
    }
    const bytes = await p.evaluate(async () => {
      const canvas = document.createElement("canvas")
      canvas.width = 192
      canvas.height = 128
      const ctx = canvas.getContext("2d")
      const stream = canvas.captureStream(15)
      const out = []
      const rec = new MediaRecorder(stream, { mimeType: "video/webm;codecs=vp8" })
      rec.ondataavailable = (e) => out.push(e.data)
      const ended = new Promise((resolve) => (rec.onstop = resolve))
      rec.start()
      for (let z = 0; z < 12; z++) {
        ctx.fillStyle = z % 2 ? "#abc" : "#139"
        ctx.fillRect(0, 0, 192, 128)
        await new Promise((r) => setTimeout(r, 85))
      }
      rec.stop()
      await ended
      return Array.from(new Uint8Array(await new Blob(out).arrayBuffer()))
    })

    if (tool === "speed") {
      await upload({ name: "sample.webm", mimeType: "video/webm", buffer: Buffer.from(bytes) })
      await inputs.first().press("End")
      await click(/apply speed/i)
      const file = await getFile()
      assert.equal(file.toString("ascii", 4, 8), "ftyp")
    } else {
      if (tool !== "compress") await p.goto("/tools/video/compress")
      await upload({ name: "sample.webm", mimeType: "video/webm", buffer: Buffer.from(bytes) })
      await click(/^Start /i)
      const buffer = await getFile(/export mp4/i)
      assert.equal(buffer.toString("ascii", 4, 8), "ftyp")
      if (tool === "compress") return
      await p.goto("/tools/" + path)
      await upload({ name: "sample.mp4", mimeType: "video/mp4", buffer })
      if (tool === "trimmer") {
        await click(/execute trim/i)
        assert.equal((await getFile()).toString("ascii", 4, 8), "ftyp")
        return
      }
      if (tool === "to-gif") {
        await click(/generate gif/i)
        assert.equal((await getFile()).toString("ascii", 0, 3), "GIF")
        return
      }
      await click(/extract frames/i)
      await m.locator("a[download]").nth(8).waitFor()
      assert.equal((await getFile(m.locator("a[download]").first())).readUInt16BE(), 0xffd8)
    }
    return
  }
  const fill = async (locator, value) => locator.first().fill(value)
  const value = async (locator, pattern) =>
    p.waitForFunction(
      ([sel, index, re]) => new RegExp(re, "i").test(document.querySelectorAll("main " + sel)[index]?.value),
      ["textarea", locator === ta ? 0 : 1, pattern.source],
    )
  switch (path) {
    case "dev/url":
      await fill(ta, "x / y")
      await value(ta.nth(1), /x%20%2F%20y/)
      break
    case "dev/uuid-hash":
      await click(/generate 5/i)
      await output(/[a-f0-9]{8}-[a-f0-9]{4}-4/i)
      await click(/hash generator/i)
      await fill(ta, "abc")
      await output(/ba7816bf/i)
      break
    case "dev/timestamp":
      await inputs.first().fill("1")
      await click(/^milliseconds$/i)
      assert.equal(await inputs.first().inputValue(), "1000")
      assert.equal(await m.locator("input[readonly]").first().inputValue(), "1970-01-01T00:00:01.000Z")
      break
    case "dev/jwt": {
      const enc = (obj) => Buffer.from(JSON.stringify(obj)).toString("base64url")
      await fill(ta, enc({ alg: "HS256", typ: "JWT" }) + "." + enc({ sub: "Example user" }) + ".example")
      await output(/Example user/)
      break
    }
    case "dev/cron":
      await click(/every monday/i)
      await m
        .locator("p")
        .filter({ hasText: /monday/i })
        .first()
        .waitFor()
      break
    case "dev/env":
      await upload({ name: "demo.env", mimeType: "text/plain", buffer: Buffer.from("SAMPLE=demo\n") })
      assert.match((await getFile()).toString(), /SAMPLE=demo/)
      break
    case "dev/html-entity":
      await fill(ta, "<hello>")
      await value(ta.nth(1), /&lt;hello&gt;/)
      break
    case "dev/color-contrast":
      await inputs.first().fill("#000000")
      await inputs.nth(1).fill("#FFFFFF")
      await output(/21(\.00)?\s*:/)
      break
    case "dev/css-effects":
      await click(/css filters/i)
      await inputs.first().press("ArrowRight")
      await value(ta, /filter:/)
      break
    case "dev/headers":
      await p.route("**/api/proxy**", (r) =>
        r.fulfill({ status: 200, headers: { "x-test": "Sample header" } }),
      )
      await fill(inputs, "https://example.test")
      await click(/analyze/i)
      await output(/sample header/i)
      break
    case "text/analyser":
      await fill(ta, "Hello world today")
      await output(/^3$/)
      break
    case "text/string-case":
      await fill(ta, "Hello World")
      await output(/hello_world/i)
      await output(/helloWorld/)
      await m.getByRole("link", { name: "Names", exact: true }).click()
      await m.getByPlaceholder(/one name/i).waitFor()
      assert.equal(await ta.first().inputValue(), "Hello World")
      break
    case "text/lorem":
      await click(/^tech$/i)
      await inputs.first().fill("2")
      await value(ta, /.{80}/)
      break
    case "text/number-base":
      await inputs.first().fill("255")
      assert.equal(await ta.first().inputValue(), "11111111")
      assert.match(await inputs.nth(1).inputValue(), /^ff$/i)
      break
    case "text/fake-data":
      await click(/synthesize data/i)
      assert.ok(JSON.parse((await getFile(m.getByTitle("JSON"))).toString()).length > 0)
      break
    case "text/unicode":
      await fill(inputs, "A")
      await click(/^A$/)
      await output(/0041/)
      break
    case "text/name-case":
      await fill(ta, "VANITY EXAMPLE")
      await click(/format all/i)
      await output(/Vanity Example/)
      break
    case "text/pastebin": {
      await fill(ta, "Vanity sample content from the browser suite")
      await click(/generate link/i)
      const url = await m.locator("a[href*='#']").first().getAttribute("href")
      await p.goto("about:blank")
      await p.goto(url)
      await output(/Vanity sample content/)
      break
    }
    case "security/rsa":
      await click(/generate key pair/i)
      await value(ta, /BEGIN PUBLIC KEY/)
      assert.ok((await ta.nth(1).inputValue()).includes("BEGIN PRIVATE KEY"))
      break
    case "math/matrix":
      await click(/2x2/i)
      await click(/^det$/i)
      for (const [i, n] of ["1", "2", "3", "4"].entries()) await inputs.nth(i).fill(n)
      await click(/calculate/i)
      await output(/^-2$/)
      break
    case "math/scientific":
      for (const key of ["7", "+", "8", "="]) await m.getByRole("button", { name: key, exact: true }).click()
      await output(/^15$/)
      break
    case "finance/currency":
      await fill(inputs, "100")
      await output(/€92.00/)
      await output(/Offline estimates/)
      await m.locator("select").first().selectOption("EUR")
      await output(/\$108\.70/)
      break
    case "browser/link-shortener":
      await p.route("**/api/proxy**", (r) => r.fulfill({ body: "https://is.gd/sample" }))
      await fill(inputs, "https://example.test/long")
      await click(/shorten link/i)
      await output(/is.gd\/sample/)
      break
    case "browser/dns":
      await p.route("https://cloudflare-dns.com/**", (r) =>
        r.fulfill({ json: { Answer: [{ type: 1, TTL: 60, data: "192.0.2.1" }] } }),
      )
      await fill(inputs, "example.test")
      await click(/lookup records/i)
      await output(/192\.0\.2\.1/)
      break
    case "browser/ip":
      await p.route("https://ipwho.is/**", (r) =>
        r.fulfill({
          json: {
            success: true,
            ip: "192.0.2.1",
            country: "Example",
            country_code: "EX",
            connection: { asn: 64500 },
          },
        }),
      )
      await fill(inputs, "192.0.2.1")
      await click(/trace ip/i)
      await output(/AS64500/)
      break
    case "browser/ssl":
      await p.route("https://api.certspotter.com/**", (r) =>
        r.fulfill({
          json: [{ issuer: { name: "Example CA" }, not_before: "2020-01-01", not_after: "2022-01-01" }],
        }),
      )
      await fill(inputs, "example.test")
      await click(/analyze cert/i)
      await output(/Example CA/)
      await output(/^expired$/i)
      break
    default:
      throw Error("No test")
  }
}
try {
  await Promise.all(
    Array.from({ length: 3 }, async () => {
      while (queue.length) {
        const path = queue.shift(),
          p = await context.newPage()
        p.on("pageerror", (e) => failures.push(path + " " + e.message.slice(0, 120)))
        try {
          await exercise(path, p)
          console.log("PASS", path)
        } catch (e) {
          failures.push(
            path +
              " " +
              e.message.slice(0, 155) +
              " " +
              (
                await p
                  .locator("main")
                  .innerText({ timeout: 600 })
                  .catch(() => "")
              )
                .split("©")[0]
                .replace(/\s+/g, " ")
                .slice(-175),
          )
        } finally {
          await p.close()
        }
      }
    }),
  )
} finally {
  await browser.close()
  await server?.close()
}
if (failures.length) {
  console.error(failures.join("\n"))
  process.exitCode = 1
}
