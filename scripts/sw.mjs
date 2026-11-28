import { createHash } from 'node:crypto'
import { readFile, readdir, writeFile } from 'node:fs/promises'
import { join, relative, sep } from 'node:path'

const directory = process.argv[2] ?? 'dist'
const files = (await readdir(directory, { recursive: true, withFileTypes: true }))
  .filter(entry => entry.isFile() && entry.name !== 'sw.js')
  .map(entry => relative(directory, join(entry.parentPath, entry.name)).split(sep).join('/')).sort()
const hash = createHash('sha256')
const template = await readFile('scripts/sw-template.js', 'utf8')
hash.update(template)
for (const file of files) hash.update(await readFile(join(directory, file)))
await writeFile(join(directory, 'sw.js'), template
  .replace('__VERSION__', hash.digest('hex').slice(0, 16))
  .replace('__FILES__', JSON.stringify(files)))
