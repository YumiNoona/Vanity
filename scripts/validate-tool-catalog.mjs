import fs from "node:fs"

const catalog = fs.readFileSync(new URL("../src/config/tools.ts", import.meta.url), "utf8")
const app = fs.readFileSync(new URL("../src/App.tsx", import.meta.url), "utf8")

const allEntries = [...catalog.matchAll(/\{\s*id:\s*"([^"]+)"[\s\S]*?path:\s*"([^"]+)"/g)]
  .map(([, id, path]) => ({ id, path }))
const publicIdsBlock = catalog.match(/export const PUBLIC_TOOL_IDS = new Set\(\[([\s\S]*?)\]\)/)?.[1] ?? ""
const publicIds = [...publicIdsBlock.matchAll(/"([^"]+)"/g)].map(([, id]) => id)
const publicIdSet = new Set(publicIds)
const entries = allEntries.filter(entry => publicIdSet.has(entry.id))
const routes = new Set([...app.matchAll(/<Route\s+path="([^"]+)"/g)].map(([, path]) => path))
const categoryNames = ["AI", "IMAGE", "PDF", "DEV", "VIDEO", "TEXT", "BROWSER", "SECURITY", "MATH", "FINANCE"]

const duplicates = (field) => {
  const counts = new Map()
  for (const entry of allEntries) counts.set(entry[field], (counts.get(entry[field]) ?? 0) + 1)
  return [...counts].filter(([, count]) => count > 1).map(([value]) => value)
}

const missingRoutes = entries.filter(({ path }) => !routes.has(path))
const categoryMismatches = []
for (const name of categoryNames) {
  const block = catalog.match(new RegExp(`export const ${name}_TOOLS:[^=]+= \\[([\\s\\S]*?)\\n\\]`))?.[1] ?? ""
  const expected = name.toLowerCase()
  for (const [, path] of block.matchAll(/path:\s*"([^"]+)"/g)) {
    if (!path.startsWith(`/tools/${expected}/`)) categoryMismatches.push(`${name}: ${path}`)
  }
}

const errors = []
const unknownPublicIds = publicIds.filter(id => !allEntries.some(entry => entry.id === id))
if (unknownPublicIds.length) errors.push(`Unknown public tool ids: ${unknownPublicIds.join(", ")}`)
if (publicIds.length !== publicIdSet.size) errors.push("Duplicate ids in PUBLIC_TOOL_IDS")
if (duplicates("id").length) errors.push(`Duplicate tool ids: ${duplicates("id").join(", ")}`)
if (duplicates("path").length) errors.push(`Duplicate tool paths: ${duplicates("path").join(", ")}`)
if (missingRoutes.length) errors.push(`Catalog paths without routes: ${missingRoutes.map(x => x.path).join(", ")}`)
if (categoryMismatches.length) errors.push(`Category/path mismatches: ${categoryMismatches.join(", ")}`)

if (errors.length) {
  console.error(errors.join("\n"))
  process.exit(1)
}

console.log(`Catalog OK: ${entries.length} curated tools (${allEntries.length} legacy routes retained), ids, categories and routes validated.`)
