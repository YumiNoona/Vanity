import assert from "node:assert/strict"
import fs from "node:fs/promises"
import { chromium } from "playwright-core"
import { preview } from "vite"
import { PDFDocument } from "pdf-lib"
import JSZip from "jszip"

const server = process.env.TEST_URL ? null : await preview({
  configFile: false, preview: { host: "127.0.0.1", port: 0 },
})
const baseURL = process.env.TEST_URL || "http://127.0.0.1:" + server.httpServer.address().port
const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || "chrome" })
const context = await browser.newContext({ baseURL, acceptDownloads: true })
context.setDefaultTimeout(10000)
const errors = []
const destinations = []
context.on("page", p => p.on("pageerror", e => errors.push([p.url(), e.message])))
await context.route("**/*", route => {
  const url = new URL(route.request().url())
  if (url.pathname.includes("ai-vision-proxy") || url.hostname === "api.openai.com" || url.pathname === "/api/ai-proxy") {
    destinations.push(url.pathname)
    return route.fulfill({ json: { text: "Test response", choices: [{ message: { content: "Test response" } }] } })
  }
  if (url.origin === baseURL) return route.continue()
  return route.abort()
})

const source = await fs.readFile("src/config/tools.ts", "utf8")
const paths = [...source.matchAll(/path:\s*"(\/tools\/[^"]+)"/g)].map(m => m[1])
const doc = await PDFDocument.create()
doc.addPage([320, 300]).drawText("Synthetic test document", { x: 10, y: 150, size: 20 })
doc.addPage([400, 300])
const pdf = { name: "input.pdf", mimeType: "application/pdf", buffer: Buffer.from(await doc.save()) }

try {
  if (!process.env.SKIP_ROUTES) {
    const queue = ["/", "/privacy", ...paths]
    await Promise.all(Array.from({ length: 3 }, async () => {
      const page = await context.newPage()
      while (queue.length) {
        const path = queue.shift()
        await page.goto(path, { waitUntil: "domcontentloaded" })
        await page.locator("main").waitFor()
        if (path.startsWith("/tools/")) {
          assert.equal(await page.locator("main a[href^='/tools/']").count() >= 40, false, "Home fallback on " + path)
        }
      }
      await page.close()
    }))
    console.log("Rendered Home, Privacy and", paths.length, "tool routes")
  }

  const p = await context.newPage()
  const main = p.locator("main")
  const open = async path => {
    await p.goto(path ? "/tools/" + path : "/", { waitUntil: "domcontentloaded" })
    await main.waitFor()
  }
  const btn = name => main.getByRole("button", { name }).first()
  const upload = file => main.locator("input[type=file]").first().setInputFiles(file)
  const download = async (name = /^export$/i) => {
    const [d] = await Promise.all([p.waitForEvent("download"), btn(name).click()])
    return fs.readFile(await d.path())
  }
  const readPDF = async name => PDFDocument.load(await download(name))
  const check = async (id, fn) => {
    try { await fn(); console.log("PASS", id) }
    catch (e) {
      errors.push([id, e.message.slice(0, 320)])
      console.error(id, e.message.slice(0, 210), (await main.innerText().catch(() => "")).slice(0, 260))
    }
  }
  await check("merge cold", async () => {
    await open("pdf/merge")
    await upload([pdf, { ...pdf, name: "another.pdf" }])
    await btn(/merge pdfs now/i).click()
    assert.equal((await readPDF(/download merged/i)).getPageCount(), 4)
  })
  await check("blank removal and recovery", async () => {
    await open("pdf/remove-blank")
    await upload({ ...pdf, buffer: Buffer.from("invalid") })
    await btn(/choose another pdf/i).click()
    await upload(pdf)
    const result = await readPDF()
    assert.deepEqual(result.getPages().map(x => x.getWidth()), [320])
  })
  await check("reorder after compile", async () => {
    await open("pdf/reorder")
    await upload(pdf)
    await btn(/compile pdf/i).click()
    await btn(/^export$/i).waitFor()
    await btn(/remove page 1/i).click()
    await btn(/compile pdf/i).click()
    assert.deepEqual((await readPDF()).getPages().map(x => x.getWidth()), [400])
  })
  await check("split", async () => {
    await open("pdf/split")
    await upload(pdf)
    const zip = await JSZip.loadAsync(await download())
    assert.deepEqual(Object.keys(zip.files), ["page-1.pdf", "page-2.pdf"])
  })
  for (const [tool, action] of [["rotate", /apply rotation/i], ["watermark", /generate watermarked/i], ["compress", /compress now/i]]) {
    await check(tool, async () => {
      await open("pdf/" + tool)
      await upload(pdf)
      await btn(action).click()
      const result = await readPDF()
      assert.equal(result.getPageCount(), 2)
      if (tool === "rotate") assert.equal(result.getPage(0).getRotation().angle, 90)
    })
  }
  await check("PDF exporter", async () => {
    await open("pdf/exporter")
    await upload(pdf)
    await btn(/start extraction/i).click()
    await main.getByText(/Export Complete/i).first().waitFor()
  })
  await check("PDF password round trip", async () => {
    await open("pdf/password")
    await upload(pdf)
    await main.locator("input[type=password]").fill("review-demo")
    await btn(/encrypt document/i).click()
    const buffer = await download()
    assert.ok(buffer.includes(Buffer.from("/Encrypt")))
    await open("pdf/password")
    await btn(/remove password/i).click()
    await upload({ ...pdf, buffer })
    await main.locator("input[type=password]").fill("review-demo")
    await btn(/unlock document/i).click()
    assert.equal((await readPDF()).getPageCount(), 2)
  })
  const img = { name: "first.png", mimeType: "image/png", buffer: await main.locator("h1").screenshot() }
  await check("multiple images and changes after compile", async () => {
    await open("pdf/images-to-pdf")
    await upload([img, { ...img, name: "second.png" }])
    await btn(/create PDF/i).click()
    assert.equal((await readPDF()).getPageCount(), 2)
    await upload({ ...img, name: "third.png" })
    await btn(/create PDF/i).click()
    assert.equal((await readPDF()).getPageCount(), 3)
  })
  for (const mode of ["EXIF", "ICC"]) {
    await check(mode, async () => {
      await open("image/privacy")
      if (mode === "ICC") await btn(/ICC Stripper/i).click()
      await main.locator("div.block input[type=file]").first().setInputFiles(img)
      await btn(/sanitize now|strip profile now/i).click()
      assert.equal((await download()).readUInt16BE(), 0xffd8)
    })
  }
  await check("switch format after bulk conversion", async () => {
    await open("image/convert")
    await btn(/^bulk convert$/i).click()
    await main.getByText(/drop multiple images/i).waitFor()
    await upload(img)
    await btn(/start bulk convert/i).click()
    await btn(/^download$/i).waitFor()
    await btn(/^png$/i).click()
    await btn(/start bulk convert/i).click()
    assert.equal((await download(/^download$/i)).toString("ascii", 1, 4), "PNG")
  })

  await check("routing after save and clear", async () => {
    await open("ai/providers")
    const row = main.locator('input[aria-label="OpenAI API key"]')
    assert.equal(await row.getAttribute("type"), "password")
    await row.fill("dummy-local-test-key")
    await main.getByRole("button", { name: "Save", exact: true }).nth(2).click()
    for (const expected of ["/v1/chat/completions", "/api/ai-vision-proxy"]) {
      await p.locator('aside a[href="/tools/ai/alt-text"]').click()
      await upload(img)
      await btn(/generate description/i).click()
      await main.getByText(/Test response/).first().waitFor()
      assert.equal(destinations.at(-1), expected)
      if (expected.startsWith("/v1")) {
        await p.locator('header a[href="/tools/ai/providers"]').click()
        await btn(/remove OpenAI key/i).click()
      }
    }
  })
  await check("PDF summarizer with simulated response", async () => {
    await open("ai/summarizer")
    await upload(pdf)
    await btn(/generate AI summary/i).click()
    await main.getByText(/Test response/).waitFor()
    assert.equal(destinations.at(-1), "/api/ai-proxy")
  })
  await check("quoted CSV", async () => {
    await open("text/format-converter")
    await btn(/^CSV$/i).click()
    const fields = main.locator("textarea:visible")
    await fields.first().fill('name,city\n"Doe, Jane","Pu""ne\nNorth"')
    await btn(/preview results/i).click()
    assert.deepEqual(JSON.parse(await fields.last().inputValue()), [{ name: "Doe, Jane", city: 'Pu"ne\nNorth' }])
  })
  await check("Markdown filtering", async () => {
    await open("text/md-preview")
    await main.locator("textarea").fill("**formatted**\n\n<form><input></form>")
    await main.locator("strong").getByText("formatted").first().waitFor()
    assert.equal(await main.locator("form").count(), 0)
  })
  await check("zero rates", async () => {
    await open("finance/studio")
    for (const expected of ["1000", "144000"]) {
      if (expected === "144000") await btn(/SIP/i).click()
      await main.locator("input[type=text]").fill("12000")
      await main.locator("input[type=number]").first().fill("0")
      await main.locator("input[type=number]").last().fill("1")
      assert.ok((await main.innerText()).replaceAll(",", "").includes("₹" + expected))
    }
  })
  await check("zero denominators", async () => {
    await open("math/percentage")
    for (const i of [3, 4]) await main.locator("input").nth(i).fill("0")
    assert.doesNotMatch(await main.innerText(), /Infinity|NaN/)
  })
  await check("CIDR validation", async () => {
    await open("browser/subnet")
    const field = main.locator("input[type=number]")
    await field.fill("33")
    assert.match(await main.innerText(), /integer prefix/)
    await field.fill("24")
    assert.match(await main.innerText(), /255\.255\.255\.0/)
  })
  await check("Android", async () => {
    await open("browser/ua")
    await main.locator("textarea").fill("Mozilla/5.0 (Linux; Android 13) Chrome/115 Mobile")
    assert.match(await main.innerText(), /Android/i)
  })
  await check("QR export", async () => {
    await open("image/code-generator")
    await main.locator("textarea:visible").first().fill("Vanity")
    await btn(/generate QR code/i).click()
    assert.equal((await download()).toString("ascii", 1, 4), "PNG")
  })
  for (const path of ["upscale", "compress", "social-resizer"]) {
    await check("image/" + path, async () => {
      await open("image/" + path)
      await upload(img)
      const bytes = await download(/export/i)
      assert.equal(bytes.toString("ascii", 1, 4), "PNG")
    })
  }
  await check("image compression size and filename", async () => {
    await open("image/compress")
    const large = await p.evaluate(() => {
      const canvas = document.createElement("canvas")
      canvas.width = canvas.height = 512
      const ctx = canvas.getContext("2d")
      const pixels = ctx.createImageData(512, 512)
      for (let i = 0; i < pixels.data.length; i += 4) {
        pixels.data[i] = (i * 0.25) % 256
        pixels.data[i + 1] = Math.floor(i / 2048) % 256
        pixels.data[i + 2] = Math.floor(128 + 127 * Math.sin(i * i))
        pixels.data[i + 3] = 255
      }
      ctx.putImageData(pixels, 0, 0)
      return canvas.toDataURL().split(",")[1]
    })
    const buffer = Buffer.from(large, "base64")
    assert.ok(buffer.length > 100 * 1024)
    await upload({ ...img, buffer })
    const [file] = await Promise.all([p.waitForEvent("download"), btn(/^export$/i).click()])
    const bytes = await fs.readFile(await file.path())
    assert.equal(file.suggestedFilename(), "vanity-compressed-first.jpg")
    assert.equal(bytes.readUInt16BE(), 0xffd8)
    assert.ok(bytes.length <= 100 * 1024)
  })
  const ta = main.locator("textarea")
  const inputs = main.locator("input:visible")
  await check("dev/formatter", async () => {
    await open("dev/formatter")
    await ta.first().fill('{"case":222}')
    await btn(/prettify/i).click()
    await main.getByText(/"case": 222/).first().waitFor()
  })
  await check("dev/color", async () => {
    await open("dev/color")
    await main.locator('input[type=text]').first().fill("#112233")
    await btn(/add to palette/i).click()
    await main.getByText("rgb(17, 34, 51)", {exact:true}).first().waitFor()
  })
  await check("dev/base64-studio", async () => {
    await open("dev/base64-studio")
    await ta.first().fill("vanity")
    assert.equal(await ta.nth(1).inputValue(), "dmFuaXR5")
  })
  await check("dev/http-builder", async () => {
    await open("dev/http-builder")
    await p.route(baseURL + "/sample",r=>r.fulfill({json:{value:12}}))
    await main.getByPlaceholder(/endpoint/i).fill(baseURL + "/sample")
    await btn(/execute/i).click()
    await main.getByText(/"value": 12/).first().waitFor()
  })
  await check("dev/regex", async () => {
    await open("dev/regex")
    await inputs.first().fill("ab")
    await ta.first().fill("ab ab")
    assert.match(await main.innerText(), /MATCHES\s+ab\s+ab/i)
  })
  await check("dev/json-schema", async () => {
    await open("dev/json-schema")
    await btn(/load sample/i).click()
    await main.getByText(/must be string/i).first().waitFor()
  })
  await check("text/password", async () => {
    await open("text/password")
    await btn(/passphrase/i).click()
    await main.getByText(/^\w+-\w+-\w+-\w+$/).first().waitFor()
  })
  await check("text/diff", async () => {
    await open("text/diff")
    await ta.first().fill("before")
    await ta.nth(1).fill("after")
    assert.match(await main.innerText(), /before\s*after/)
  })
  await check("text/table-to-md", async () => {
    await open("text/table-to-md")
    await ta.first().fill('name,count\n"a,b",12')
    assert.match(await main.innerText(), /\| a,b \| 12 \|/)
  })
  await check("security/totp", async () => {
    await open("security/totp")
    await inputs.first().fill("JBSWY3DPEHPK3PXP")
    await main.getByText(/^\d{6}$/).first().waitFor()
  })
  await check("security/bcrypt", async () => {
    await open("security/bcrypt")
    await main.locator('textarea:visible,input[type=text]:visible,input[type=password]:visible').first().fill("test only")
    await btn(/generate hash/i).click()
    await main.getByText(/^\$2[aby]\$10\$/).first().waitFor()
  })
  await check("math/units", async () => {
    await open("math/units")
    await btn(/weight/i).click()
    await main.locator("input[type=number]").first().fill("10")
    await main.getByText(/10,000/).first().waitFor()
  })
  await check("math/aspect-ratio", async () => {
    await open("math/aspect-ratio")
    await btn(/16:9/).click()
    await main.getByPlaceholder("1920").first().fill("640")
    assert.equal(await inputs.nth(3).inputValue(), "360")
  })
  await check("finance/gst", async () => {
    await open("finance/gst")
    await inputs.first().fill("100")
    await btn(/remove gst/i).click()
    assert.match(await main.innerText(), /84\.75/)
  })
  await check("keyboard dialog", async () => {
    await open("")
    const support = p.locator("header button")
    await support.focus()
    await p.keyboard.press("Enter")
    await p.getByRole("dialog").waitFor()
    await p.keyboard.press("Tab")
    assert.equal(await p.locator("dialog :focus").count(), 1)
    await p.keyboard.press("Escape")
    await p.getByRole("dialog").waitFor({ state: "hidden" })
    assert.equal(await support.evaluate(el => document.activeElement === el), true)
  })
  await check("mobile search and navigation", async () => {
    await p.setViewportSize({ width: 375, height: 812 })
    await open("")
    const search = main.locator("input").first()
    await search.fill("resize image")
    await main.locator('a[href="/tools/image/social-resizer"]').first().waitFor()
    await search.fill("")
    await main.locator('a[href="/tools/dev/regex"]').last().click()
    await main.locator("h1").filter({ hasText: /regex/i }).waitFor()
    assert.equal(await main.evaluate(el => el.scrollTop), 0)
  })

  assert.deepEqual(errors, [])
} finally {
  await browser.close()
  await server?.close()
}
