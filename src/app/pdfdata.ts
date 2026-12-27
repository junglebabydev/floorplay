// Fonts, character maps and picture decoders that some PDFs need, by file name. Each is fetched only when a file
// asks for it. Kept apart from pdf.ts so that the list of addresses is not part of the main download.
const files = import.meta.glob<string>(
  ['/node_modules/pdfjs-dist/cmaps/*.bcmap', '/node_modules/pdfjs-dist/standard_fonts/*.{pfb,ttf}', '/node_modules/pdfjs-dist/wasm/*.wasm'],
  { query: '?url&no-inline', import: 'default', eager: true },
)
const urls = new Map(Object.entries(files).map(([path, url]) => [path.slice(path.lastIndexOf('/') + 1), url]))

export class DataFactory {
  async fetch({ filename }: { filename: string }): Promise<Uint8Array> {
    const url = urls.get(filename)
    const res = url && await fetch(url)
    if (!res || !res.ok) throw new Error(`Missing PDF data: ${filename}`)
    return new Uint8Array(await res.arrayBuffer())
  }
}
