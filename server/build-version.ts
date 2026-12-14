import { writeFileSync } from 'node:fs'
import { version } from '../src/version.ts'
writeFileSync('dist/version.json', JSON.stringify({ version }))
