// Rasterize the art-directed vector hero assets to PNG with sharp.
// Keeps the vector sources authoritative and avoids image-model cost.
const sharp = require('sharp')
const path = require('path')

const root = process.cwd()
const jobs = [
  ['public/brand/hero-onchain.svg', 'public/brand/hero-onchain.png', 1600, 900],
  ['public/brand/settlement-record.svg', 'public/brand/settlement-record.png', 800, 800],
]

Promise.all(jobs.map(([src, out, width, height]) =>
  sharp(path.join(root, src)).resize(width, height).png().toFile(path.join(root, out)).then(() => console.log('wrote', out))
)).catch((err) => { console.error(err.message); process.exit(1) })
