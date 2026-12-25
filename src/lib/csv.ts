import Papa from "papaparse"

export function parseRows(input: string, delimiter = ",") {
  const { data, errors } = Papa.parse<string[]>(input, { delimiter, skipEmptyLines: true })
  if (errors.length) throw new Error(errors[0].message)
  if (data.some(row => row.length !== data[0].length)) throw new Error("Columns differ between rows")
  return data
}

export function convertCsv(input: string, toJson: boolean) {
  if (toJson) {
    const [headers, ...rows] = parseRows(input)
    if (!headers || new Set(headers).size !== headers.length) throw new Error("Expected unique column names")
    return JSON.stringify(rows.map(row => Object.fromEntries(headers.map((h, i) => [h, row[i]]))), null, 2)
  }
  const rows = JSON.parse(input)
  if (!Array.isArray(rows) || !rows.length || rows.some(row => !row || typeof row !== "object" || Array.isArray(row)))
    throw new Error("Expected an array of objects")
  const columns = [...new Set<string>(rows.flatMap(row => Object.keys(row)))]
  return Papa.unparse(rows, { columns })
}
