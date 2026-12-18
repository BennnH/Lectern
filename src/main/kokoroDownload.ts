import { createHash } from 'crypto'
import { mkdir, open, readFile, rename, rm, statfs, writeFile } from 'fs/promises'
import { dirname, join } from 'path'
import { inflateRawSync } from 'zlib'

// Downloading the natural voices (Kokoro). This is the only time Lectern goes online, and only
// when you press Download in Settings. It fetches these exact files and nothing else:
//
// - The speech model: Kokoro 82M v1.0 by hexgrad, in the ONNX format with word timings, by
//   onnx-community (Apache 2.0, 326 MB), from Hugging Face, pinned to one exact version
// - 13 of Kokoro's English voices, from the same place (0.5 MB each)
// - British and American pronunciation dictionaries, from misaki 0.9.4 (Kokoro's own
//   text-to-sounds tool, by hexgrad, Apache 2.0), from PyPI
//
// They're all data, never run as programs. Each file must be exactly the expected size and
// match its SHA-256 checksum, or nothing is installed. Downloads go to a separate folder that's
// only renamed into place once everything has checked out, so a half-finished or cancelled
// download never looks installed.

const MODEL =
  'https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX-timestamped/resolve/dd4401a9add81ac692d20e240d22ec9dda82cc29'
const DICTIONARIES =
  'https://files.pythonhosted.org/packages/82/ec/0ee4110ddb54278b8f21c40a140370ae8f687036c4edf578316602697c56/misaki-0.9.4-py3-none-any.whl'

export type Download = { url: string; file: string; bytes: number; sha256: string }
// A file inside a downloaded .zip (a Python wheel is one)
export type Unpacked = { from: string; entry: string; file: string; sha256: string }

const VOICES: [string, string][] = [
  ['bf_emma', '669fe0647f9dd04fcab92f1439a40eeb4c8b4ab1f82e4996fe3d918ce4a63b73'],
  ['bf_isabella', '3754352c4aaa46d17f27654ab7518d65b62ad6163a0f55a5f4330c2da2c4e94f'],
  ['bm_george', 'c4b235a4c1f2cd3b939fed08b899ce9385638b763f7b73a59616c4fc9bd6c9bc'],
  ['bm_fable', 'f889083196807b4adb15e9204252165f503b8d33d3982e681c52443c49d798f1'],
  ['af_heart', 'd583ccff3cdca2f7fae535cb998ac07e9fcb90f09737b9a41fa2734ec44a8f0b'],
  ['af_bella', 'f69d836209b78eb8c66e75e3cda491e26ea838a3674257e9d4e5703cbaf55c8b'],
  ['af_nicole', 'cd2191ab31b914ed7b318416b0e4440fdf392ddad9106a060819aa600a64f59a'],
  ['af_aoede', '4a004c33430762e2461eedb2013fad808ef4ab3121f5300f554476caf58d8361'],
  ['af_kore', '9be5221b6a941c04b561959b8ff0b06e809444dcc4ab7e75a7b23606f691819e'],
  ['af_sarah', '4409fbc125afabacc615d94db5398d847006a737b0247d6892b7a9a0007a2f0a'],
  ['am_michael', '1d1f21dd8da39c30705cd4c75d039d265e9bc4a2a93ed09bc9e1b1225eb95ba1'],
  ['am_fenrir', 'c27989f741f7ee34d273a39d8a595cc0837d35f5ced9a29b7cc162614616df43'],
  ['am_puck', 'fcf73c989033e9233e0b98713eca600c8c74dcc1614b37009d5450ff4a2274a0']
]

export const DOWNLOADS: Download[] = [
  {
    url: `${MODEL}/onnx/model.onnx`,
    file: 'model.onnx',
    bytes: 325_532_171,
    sha256: '651ea8291843a92276a4a003581a215cb07d15e47dde6fcfb1b768f9a1682054'
  },
  ...VOICES.map(([voice, sha256]) => ({
    url: `${MODEL}/voices/${voice}.bin`,
    file: `voices/${voice}.bin`,
    bytes: 522_240,
    sha256
  })),
  {
    url: DICTIONARIES,
    file: 'misaki.whl',
    bytes: 3_617_774,
    sha256: '90e2eeb169786c014c429e5058d2ea6bcd02d651f2a24450ba6c9ffc0f8da15a'
  }
]

export const UNPACKED: Unpacked[] = [
  ['gb_gold', '29e62f4b60261c88f7f3c2c7811ca3825978948090b72d2b27d565b729282f71'],
  ['gb_silver', '48131e2d92ccc41655f4543e87e0f938e71463eb5a54be7f0693bb712ebb6bce'],
  ['us_gold', 'dc414872a49a28ae6c141463d502fd945f3b2fde040484fdc47d00cc4612686f'],
  ['us_silver', 'de8f67be911bb6c659187b4a65fd966b6a30e56350e0f790d763210b053ac475']
].map(([name, sha256]) => ({
  from: 'misaki.whl',
  entry: `misaki/data/${name}.json`,
  file: `dictionaries/${name}.json`,
  sha256
}))

// What's downloaded so far, in bytes
export type Progress = { done: number; total: number }

// Give up on a download that's sent nothing for this long
const STALLED_MS = 60_000

const sha256Of = (data: Uint8Array): string => createHash('sha256').update(data).digest('hex')

// Downloads one file into `path`, checking its size and checksum as it goes
async function fetchFile(
  download: Download,
  path: string,
  onBytes: (bytes: number) => void,
  signal: AbortSignal
): Promise<void> {
  // Gives up if nothing arrives for a while (as well as if it's cancelled)
  const stalled = new AbortController()
  let timer = setTimeout(() => stalled.abort(), STALLED_MS)
  const file = await open(path, 'w')
  try {
    const response = await fetch(download.url, {
      signal: AbortSignal.any([signal, stalled.signal])
    })
    if (!response.ok || !response.body) {
      throw new Error(`Couldn’t download ${download.file} (the server said ${response.status})`)
    }
    const hash = createHash('sha256')
    let bytes = 0
    for await (const chunk of response.body as AsyncIterable<Uint8Array>) {
      clearTimeout(timer)
      timer = setTimeout(() => stalled.abort(), STALLED_MS)
      bytes += chunk.length
      if (bytes > download.bytes) throw new Error(`${download.file} is bigger than it should be`)
      hash.update(chunk)
      await file.write(chunk)
      onBytes(chunk.length)
    }
    if (bytes !== download.bytes) throw new Error(`${download.file} didn’t download completely`)
    if (hash.digest('hex') !== download.sha256) {
      throw new Error(`${download.file} didn’t match its checksum, so it wasn’t used`)
    }
  } catch (error) {
    if (signal.aborted) throw error
    if (stalled.signal.aborted) {
      throw new Error('The download stopped responding. Check your connection and try again.', {
        cause: error
      })
    }
    // What fetch says when it can't connect at all (offline, say)
    if (error instanceof TypeError) {
      throw new Error('Couldn’t connect to download them. Check your connection and try again.', {
        cause: error
      })
    }
    throw error
  } finally {
    clearTimeout(timer)
    await file.close()
  }
}

// Reads some files out of a .zip, without needing any unzip tool
export function unzip(zip: Buffer, entries: string[]): Map<string, Buffer> {
  const end = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]))
  if (end < 0) throw new Error('The dictionaries package isn’t a zip file')
  const count = zip.readUInt16LE(end + 10)
  let at = zip.readUInt32LE(end + 16) // where the list of files starts
  const found = new Map<string, Buffer>()
  for (let i = 0; i < count; i += 1) {
    if (zip.readUInt32LE(at) !== 0x02014b50) throw new Error('The dictionaries package is damaged')
    const method = zip.readUInt16LE(at + 10)
    const size = zip.readUInt32LE(at + 20)
    const nameLength = zip.readUInt16LE(at + 28)
    const extraLength = zip.readUInt16LE(at + 30)
    const commentLength = zip.readUInt16LE(at + 32)
    const local = zip.readUInt32LE(at + 42)
    const name = zip.toString('utf8', at + 46, at + 46 + nameLength)
    if (entries.includes(name)) {
      if (zip.readUInt32LE(local) !== 0x04034b50) {
        throw new Error('The dictionaries package is damaged')
      }
      const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28)
      const data = zip.subarray(start, start + size)
      if (method === 0) found.set(name, Buffer.from(data))
      else if (method === 8) found.set(name, inflateRawSync(data))
      else throw new Error('The dictionaries package uses an unexpected format')
    }
    at += 46 + nameLength + extraLength + commentLength
  }
  return found
}

// Downloads everything into `folder`. Resolves once it's all in place; rejects (leaving nothing
// behind) if anything fails or `signal` cancels it.
export async function downloadAll(
  folder: string,
  onProgress: (progress: Progress) => void,
  signal: AbortSignal,
  downloads: Download[] = DOWNLOADS,
  unpacked: Unpacked[] = UNPACKED
): Promise<void> {
  const partial = `${folder}.partial`
  const total = downloads.reduce((sum, download) => sum + download.bytes, 0)
  await rm(partial, { recursive: true, force: true })
  await mkdir(partial, { recursive: true })
  try {
    // Room for the downloads, with some to spare
    const space = await statfs(partial)
    const needed = Math.round(total / 1e6)
    if (space.bavail * space.bsize < total + 50_000_000) {
      throw new Error(`There isn’t enough free space (the natural voices need about ${needed} MB)`)
    }
    let done = 0
    onProgress({ done, total })
    for (const download of downloads) {
      if (signal.aborted) throw signal.reason
      const path = join(partial, download.file)
      await mkdir(dirname(path), { recursive: true })
      await fetchFile(
        download,
        path,
        (bytes) => {
          done += bytes
          onProgress({ done, total })
        },
        signal
      )
    }
    // The dictionaries come out of the package they were downloaded in
    for (const file of unpacked) {
      const zip = await readFile(join(partial, file.from))
      const data = unzip(zip, [file.entry]).get(file.entry)
      if (!data || sha256Of(data) !== file.sha256) {
        throw new Error(`${file.file} didn’t match its checksum, so it wasn’t used`)
      }
      await mkdir(dirname(join(partial, file.file)), { recursive: true })
      await writeFile(join(partial, file.file), data)
    }
    for (const from of new Set(unpacked.map((file) => file.from))) {
      await rm(join(partial, from), { force: true })
    }
    // Everything checked out: swap it into place
    await rm(folder, { recursive: true, force: true })
    await rename(partial, folder)
  } catch (error) {
    await rm(partial, { recursive: true, force: true })
    throw error
  }
}
