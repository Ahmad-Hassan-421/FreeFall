import { mkdir, writeFile } from 'node:fs/promises'
import sharp from 'sharp'
import icons from 'png2icons'

await mkdir('build', { recursive: true })
await mkdir('src/renderer/assets', { recursive: true })

// Crop the finished app tile and the monochrome mark from the supplied brand sheet.
const original = 'Logo.jpeg'
const appTile = { left: 835, top: 889, width: 201, height: 201 }
const mask = Buffer.from(
  '<svg width="1024" height="1024" xmlns="http://www.w3.org/2000/svg"><rect width="1024" height="1024" rx="226"/></svg>',
)
const icon = await sharp(original)
  .extract(appTile)
  .resize(1024, 1024)
  .ensureAlpha()
  .composite([{ input: mask, blend: 'dest-in' }])
  .png()
  .toBuffer()

await writeFile('build/icon.png', icon)
await writeFile('build/icon.ico', icons.createICO(icon, icons.BICUBIC, 0, true))
await writeFile('build/icon.icns', icons.createICNS(icon, icons.BICUBIC, 0))
await sharp(icon).resize(192).webp({ quality: 95 }).toFile('src/renderer/assets/logo.webp')
for (const size of [16, 32]) {
  await sharp(icon)
    .resize(size)
    .png()
    .toFile('build/tray-' + size + '.png')
}

const mark = { left: 2114, top: 930, width: 116, height: 96 }
const grayscale = await sharp(original).extract(mark).greyscale().raw().toBuffer()
const rgba = Buffer.alloc(mark.width * mark.height * 4)
for (let index = 0; index < grayscale.length; index++) {
  rgba[index * 4 + 3] = Math.max(0, Math.min(255, Math.round(((217 - grayscale[index]) * 255) / 180)))
}
for (const size of [16, 32]) {
  const pad = size / 16
  await sharp(rgba, { raw: { width: mark.width, height: mark.height, channels: 4 } })
    .resize(size - pad * 2, size - pad * 2, { fit: 'contain', background: '#0000' })
    .extend({ top: pad, bottom: pad, left: pad, right: pad, background: '#0000' })
    .png()
    .toFile(size === 16 ? 'build/trayTemplate.png' : 'build/trayTemplate@2x.png')
}
