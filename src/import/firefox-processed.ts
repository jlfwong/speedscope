import {ByteFormatter, RawValueFormatter, TimeFormatter} from '../lib/value-formatters'
import {FrameInfo, Profile, ProfileGroup, StackListProfileBuilder} from '../lib/profile'

interface ProcessedFirefoxLib {
  name: string
}

interface ProcessedFirefoxSourceTable {
  filename: number[]
}

interface ProcessedFirefoxNativeSymbols {
  libIndex: number[]
}

interface ProcessedFirefoxResourceTable {
  name: number[]
  host: Array<number | null>
}

interface ProcessedFirefoxFuncTable {
  name: number[]
  resource: number[]
  // Newer versions point into the `sources` table; older ones store the file
  // name's string index directly in `fileName`.
  source?: Array<number | null>
  fileName?: Array<number | null>
  lineNumber: Array<number | null>
  columnNumber: Array<number | null>
}

interface ProcessedFirefoxFrameTable {
  func: number[]
  nativeSymbol: Array<number | null>
}

interface ProcessedFirefoxStackTable {
  frame: number[]
  prefix: Array<number | null>
}

// The tables needed to resolve a thread's stacks. Depending on the format
// version, each of them lives either on the thread or in `profile.shared`.
interface ProcessedFirefoxTables {
  stringArray: string[]
  stackTable: ProcessedFirefoxStackTable
  frameTable: ProcessedFirefoxFrameTable
  funcTable: ProcessedFirefoxFuncTable
  resourceTable: ProcessedFirefoxResourceTable
  nativeSymbols?: ProcessedFirefoxNativeSymbols
  sources?: ProcessedFirefoxSourceTable
}

type PartialTables = Partial<ProcessedFirefoxTables>

interface ProcessedFirefoxSamplesTable {
  stack: Array<number | null>
  time?: number[]
  timeDeltas?: number[]
  weight: number[] | null
  weightType: 'samples' | 'tracing-ms' | 'bytes'
  length: number
}

interface ProcessedFirefoxThread extends PartialTables {
  name: string
  pid: string | number
  tid: string | number
  samples: ProcessedFirefoxSamplesTable
}

interface ProcessedFirefoxProfile {
  meta: {
    product?: string
    preprocessedProfileVersion: number
  }
  libs: ProcessedFirefoxLib[]
  shared?: PartialTables
  threads: ProcessedFirefoxThread[]
}

// The processed format has moved its tables over time: older versions keep
// every table on each thread, intermediate ones share only `stringArray`, and
// recent ones share all of them in `profile.shared`. Each table is looked up on
// the thread first and then in `shared`, so all of these layouts are accepted.
export function isProcessedFirefoxProfile(profile: any): profile is ProcessedFirefoxProfile {
  return Boolean(
    profile &&
      typeof profile === 'object' &&
      profile.meta &&
      typeof profile.meta.preprocessedProfileVersion === 'number' &&
      Array.isArray(profile.threads) &&
      Array.isArray(profile.libs) &&
      profile.threads.every((thread: any) => thread && getTables(profile, thread) != null),
  )
}

function getTables(
  profile: ProcessedFirefoxProfile,
  thread: ProcessedFirefoxThread,
): ProcessedFirefoxTables | null {
  const shared = profile.shared ?? {}
  const tables: PartialTables = {
    stringArray: thread.stringArray ?? shared.stringArray,
    stackTable: thread.stackTable ?? shared.stackTable,
    frameTable: thread.frameTable ?? shared.frameTable,
    funcTable: thread.funcTable ?? shared.funcTable,
    resourceTable: thread.resourceTable ?? shared.resourceTable,
    nativeSymbols: thread.nativeSymbols ?? shared.nativeSymbols,
    sources: thread.sources ?? shared.sources,
  }
  if (
    !Array.isArray(tables.stringArray) ||
    !tables.stackTable ||
    !tables.frameTable ||
    !tables.funcTable ||
    !tables.resourceTable
  ) {
    return null
  }
  return tables as ProcessedFirefoxTables
}

export function importFromProcessedFirefox(
  processedProfile: ProcessedFirefoxProfile,
): ProfileGroup {
  const threads = processedProfile.threads.filter(thread => thread.samples.length > 0)
  if (threads.length === 0) {
    throw new Error('Firefox processed profile does not contain any samples')
  }

  const threadNames = makeThreadNames(threads)
  const profiles = threads.map((thread, index) => {
    const tables = getTables(processedProfile, thread)
    if (!tables) {
      throw new Error(`Firefox processed profile is missing tables for thread ${thread.name}`)
    }
    return importThread(processedProfile.libs, tables, thread, threadNames[index])
  })
  const geckoMainIndex = threads.findIndex(thread => thread.name === 'GeckoMain')

  return {
    name: '',
    indexToView: geckoMainIndex === -1 ? 0 : geckoMainIndex,
    profiles,
  }
}

function importThread(
  libs: ProcessedFirefoxLib[],
  tables: ProcessedFirefoxTables,
  thread: ProcessedFirefoxThread,
  profileName: string,
): Profile {
  const builder = new StackListProfileBuilder()
  const funcCache = new Map<number, FrameInfo | null>()
  const timestamps = getTimestamps(thread.samples)
  const shouldUseWeights = thread.samples.weight != null && thread.samples.weightType !== 'samples'

  for (let sampleIndex = 0; sampleIndex < thread.samples.length; sampleIndex++) {
    const stackIndex = thread.samples.stack[sampleIndex]
    if (stackIndex == null) {
      continue
    }

    const stack = extractStack(libs, tables, stackIndex, funcCache)
    if (stack.length === 0) {
      continue
    }

    if (shouldUseWeights) {
      const weight = thread.samples.weight![sampleIndex] ?? 0
      if (weight < 0) {
        throw new Error('Firefox processed profiles with negative sample weights are unsupported')
      }
      builder.appendSampleWithWeight(stack, weight)
    } else if (timestamps) {
      builder.appendSampleWithTimestamp(stack, timestamps[sampleIndex])
    } else {
      const weight = thread.samples.weight?.[sampleIndex] ?? 1
      if (weight < 0) {
        throw new Error('Firefox processed profiles with negative sample weights are unsupported')
      }
      builder.appendSampleWithWeight(stack, weight)
    }
  }

  const profile = builder.build()
  profile.setName(profileName)

  if (thread.samples.weightType === 'bytes') {
    profile.setValueFormatter(new ByteFormatter())
  } else if (shouldUseWeights || timestamps) {
    profile.setValueFormatter(new TimeFormatter('milliseconds'))
  } else {
    profile.setValueFormatter(new RawValueFormatter())
  }

  return profile
}

function makeThreadNames(threads: ProcessedFirefoxThread[]): string[] {
  const nameCounts = new Map<string, number>()

  for (const thread of threads) {
    const current = nameCounts.get(thread.name) || 0
    nameCounts.set(thread.name, current + 1)
  }

  return threads.map(thread => {
    if ((nameCounts.get(thread.name) || 0) === 1) {
      return thread.name
    }
    return `${thread.name} (${thread.pid}:${thread.tid})`
  })
}

function getTimestamps(samples: ProcessedFirefoxSamplesTable): number[] | null {
  if (samples.time) {
    return samples.time
  }
  if (!samples.timeDeltas) {
    return null
  }

  let current = 0
  return samples.timeDeltas.map(delta => {
    current += delta
    return current
  })
}

function extractStack(
  libs: ProcessedFirefoxLib[],
  tables: ProcessedFirefoxTables,
  stackIndex: number,
  funcCache: Map<number, FrameInfo | null>,
): FrameInfo[] {
  const {stackTable} = tables
  const frameIndexes: number[] = []
  let currentStackIndex: number | null = stackIndex

  while (currentStackIndex != null) {
    frameIndexes.push(stackTable.frame[currentStackIndex])
    currentStackIndex = stackTable.prefix[currentStackIndex]
  }

  frameIndexes.reverse()

  // Frames from self-hosted JS and resource: URLs (Firefox internals) are
  // dropped, matching the raw Gecko importer in firefox.ts. Their callees are
  // attached to the nearest kept ancestor, and a sample whose frames are all
  // dropped ends up with an empty stack and is skipped by the caller.
  const stack: FrameInfo[] = []
  for (const frameIndex of frameIndexes) {
    const frame = resolveFrame(libs, tables, frameIndex, funcCache)
    if (frame) {
      stack.push(frame)
    }
  }
  return stack
}

// The frame table has a row per (function, address/line) pair, so one function
// can appear in several rows. Frames are keyed by function index so that a
// function is shown as a single frame, as the Firefox Profiler's call tree does.
// Line and column therefore come from the function, not the individual frame.
function resolveFrame(
  libs: ProcessedFirefoxLib[],
  tables: ProcessedFirefoxTables,
  frameIndex: number,
  funcCache: Map<number, FrameInfo | null>,
): FrameInfo | null {
  const {stringArray, frameTable, funcTable} = tables
  const funcIndex = frameTable.func[frameIndex]

  const cached = funcCache.get(funcIndex)
  if (cached !== undefined) {
    return cached
  }

  const name = stringArray[funcTable.name[funcIndex]] || '(unknown)'
  const file = resolveFrameFile(libs, tables, frameIndex, funcIndex)

  if (shouldIgnoreFrame(file)) {
    funcCache.set(funcIndex, null)
    return null
  }

  const info: FrameInfo = {
    key: funcIndex,
    name,
  }

  if (file) {
    info.file = file
  }

  const line = funcTable.lineNumber[funcIndex]
  const col = funcTable.columnNumber[funcIndex]
  if (line != null) {
    info.line = line
  }
  if (col != null) {
    info.col = col
  }

  funcCache.set(funcIndex, info)
  return info
}

function resolveFrameFile(
  libs: ProcessedFirefoxLib[],
  tables: ProcessedFirefoxTables,
  frameIndex: number,
  funcIndex: number,
): string | undefined {
  const {stringArray, frameTable, funcTable, resourceTable, nativeSymbols, sources} = tables

  const sourceIndex = funcTable.source?.[funcIndex]
  if (sourceIndex != null && sources) {
    return stringArray[sources.filename[sourceIndex]]
  }

  const fileNameIndex = funcTable.fileName?.[funcIndex]
  if (fileNameIndex != null) {
    return stringArray[fileNameIndex]
  }

  const resourceIndex = funcTable.resource[funcIndex]
  if (resourceIndex != null && resourceIndex !== -1) {
    const resourceName = stringArray[resourceTable.name[resourceIndex]]
    const hostIndex = resourceTable.host[resourceIndex]
    const host = hostIndex == null ? null : stringArray[hostIndex]
    if (resourceName) {
      return resourceName
    }
    if (host) {
      return host
    }
  }

  const nativeSymbolIndex = frameTable.nativeSymbol[frameIndex]
  if (nativeSymbolIndex != null && nativeSymbols) {
    const libIndex = nativeSymbols.libIndex[nativeSymbolIndex]
    return libs[libIndex]?.name
  }

  return undefined
}

function shouldIgnoreFrame(file: string | undefined) {
  return Boolean(
    file &&
      (file === 'self-hosted' || file.startsWith('self-hosted:') || file.startsWith('resource:')),
  )
}
