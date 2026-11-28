import { createHash } from 'node:crypto'
import { readFile, readdir, writeFile } from 'node:fs/promises'

const files = (await readdir('dist', { recursive: true, withFileTypes: true }))
  .filter(entry => entry.isFile() && entry.name !== 'sw.js')
  .map(entry => `${entry.parentPath}/${entry.name}`.slice(4)).sort()
const hash = createHash('sha256')
for (const file of files) hash.update(await readFile(`dist${file}`))
const template = await readFile('scripts/sw-template.js', 'utf8')
await writeFile('dist/sw.js', template
  .replace('__VERSION__', hash.digest('hex').slice(0, 16))
  .replace('__FILES__', JSON.stringify(files)))
