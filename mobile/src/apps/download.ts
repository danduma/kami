export type BuildFile = { path: string; size: number; sha256: string }
export type Build = { id: string; bytes: number; files: BuildFile[] }
export type BuildDisk = {
  read(path: string): Promise<Uint8Array | undefined>
  write(path: string, value: Uint8Array): Promise<void>
  remove(path: string): Promise<void>
  folder(path: string): string
}
/** Which bytes of a file. */
export type FilePart = { from: number; size: number }
/** Without a part it gives the whole file, of that many bytes. It waits for a lost connection by itself. */
export type FetchFile = (app: string, build: string, path: string, size: number, part?: FilePart) => Promise<Uint8Array>
export const appFolder = (id: string) => encodeURIComponent(id)
export const buildFolder = (id: string, build: string) => appFolder(id) + '/builds/' + encodeURIComponent(build)

// The way to the server is often long. One file after another would wait for it once for each file.
const atOnce = 6
// A lost connection costs only the part that was on its way.
const partSize = 1024 * 1024

/** The final directory exists before it is opened; a running page never follows a rename. */
export async function download(disk: BuildDisk, fetchFile: FetchFile, hash: (value: Uint8Array) => string,
  id: string, build: Build, progress: (loaded: number, total: number) => void, alive: () => void) {
  const root = appFolder(id), folder = buildFolder(id, build.id)
  if (!build.files.some(file => file.path === 'index.html')) throw Error('Missing index.html')
  // Files with the same content are fetched once.
  const contents = new Map<string, BuildFile[]>()
  for (const file of build.files) {
    // These paths become native filesystem paths, not URL paths.
    if (!file.path || file.path.startsWith('/') || file.path.includes('\\') || file.path.split('/').some(part => !part || part === '.' || part === '..')) throw Error('Invalid build path')
    if (!/^[a-f0-9]{64}$/.test(file.sha256)) throw Error('Invalid file hash')
    contents.set(file.sha256, [...contents.get(file.sha256) ?? [], file])
  }
  let loaded = 0, failure: { error: unknown } | undefined
  const came = (size: number) => { if (!failure) progress(loaded += size, build.bytes) }
  came(0)

  const waiting: (() => void)[] = []
  let busy = 0
  async function turn<T>(work: () => Promise<T>) {
    if (busy >= atOnce) await new Promise<void>(go => waiting.push(go))
    else busy++
    try {
      if (failure) throw failure.error
      return await work()
    } finally { const next = waiting.shift(); if (next) next(); else busy-- }
  }
  async function fetched(file: BuildFile) {
    const get = async (part?: FilePart) => { const data = await turn(() => fetchFile(id, build.id, file.path, file.size, part)); alive(); came(data.length); return data }
    if (file.size <= partSize * 2) return get()
    const content = new Uint8Array(file.size)
    await together(Array.from({ length: Math.ceil(file.size / partSize) }, (_, at) => async () => {
      const from = at * partSize, size = Math.min(partSize, file.size - from), data = await get({ from, size })
      if (data.length !== size) throw Error('File part mismatch: ' + file.path)
      content.set(data, from)
    }))
    return content
  }
  /** Ends only when all have ended: what is deleted afterwards must not be written again. */
  async function together(works: (() => Promise<void>)[]) {
    await Promise.all(works.map(work => work().catch(error => { failure ??= { error } })))
    if (failure) throw failure.error
  }
  await together([...contents.values()].map(files => async () => {
    const [file] = files, blob = root + '/blobs/' + file.sha256
    let content = await disk.read(blob)
    if (content && content.length === file.size && hash(content) === file.sha256) came(file.size)
    else {
      content = await fetched(file)
      if (content.length !== file.size || hash(content) !== file.sha256) throw Error('File hash mismatch: ' + file.path)
      await disk.write(blob, content)
    }
    alive()
    // Copies, not symlinks: native views refuse links inside a build.
    for (const { path } of files) await disk.write(folder + '/' + path, content)
    came(file.size * (files.length - 1))
  }))
  alive()
  return disk.folder(folder)
}
