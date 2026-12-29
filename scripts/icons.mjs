import { mkdir, writeFile } from 'node:fs/promises'
import sharp from 'sharp'
import icons from 'png2icons'

await mkdir('build', { recursive: true })
await mkdir('src/renderer/assets', { recursive: true })
const icon = await sharp('Logo.jpeg').rotate().resize(1024, 1024, {
  fit: 'cover',
  position: 'centre'
}).png().toBuffer()
await writeFile('build/icon.png', icon)
await writeFile('build/icon.ico', icons.createICO(icon, icons.BICUBIC, 0, true))
await writeFile('build/icon.icns', icons.createICNS(icon, icons.BICUBIC, 0))
await sharp(icon).resize(192).webp({ quality: 95 }).toFile('src/renderer/assets/logo.webp')
for (const size of [16, 32]) {
  await sharp(icon).resize(size).png().toFile('build/tray-' + size + '.png')
}
const silhouette = Buffer.from('<svg width="64" height="64" xmlns="http://www.w3.org/2000/svg"><path d="M11 7h42v11H23v11h23v11H23v17H11z"/></svg>')
await sharp(silhouette).resize(16).png().toFile('build/trayTemplate.png')
await sharp(silhouette).resize(32).png().toFile('build/trayTemplate@2x.png')
