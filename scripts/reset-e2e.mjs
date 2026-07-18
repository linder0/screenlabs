import { rmSync } from 'fs'
import { tmpdir } from 'os'
import { join, resolve } from 'path'

const root = resolve(process.env.SS_E2E_USER_DATA || join(tmpdir(), 'screen-studio-dupe-e2e'))
const tempRoot = resolve(tmpdir())

if (root !== tempRoot && root.startsWith(tempRoot + '/')) {
  rmSync(root, { recursive: true, force: true })
} else {
  throw new Error(`refusing to reset E2E data outside the temporary directory: ${root}`)
}
