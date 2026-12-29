import { existsSync, readFileSync } from 'node:fs'
import { parse } from 'dotenv'

const path = ['.env', '.env.txt'].find(existsSync)
const values = path ? parse(readFileSync(path)) : {}
for (const name of Object.keys(parse(readFileSync('.env.example')))) {
  const present = Boolean(values[name]?.trim())
  console.log((present ? '✓ ' : '✗ ') + name)
  if (!present && name.endsWith('_API_KEY')) process.exitCode = 1
}
