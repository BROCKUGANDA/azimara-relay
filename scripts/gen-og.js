// Generates public/og.png (1200x630) from an SVG card using sharp.
// No browser/Playwright dependency and no hardcoded project path — the vector
// source is the single source of truth for the Open Graph image.
const sharp = require('sharp')
const path = require('path')
const fs = require('fs')

const ROOT = process.cwd()
const OUT = path.join(ROOT, 'public', 'og.png')

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">
  <defs>
    <linearGradient id="plate" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#1A1233"/><stop offset="1" stop-color="#070B14"/>
    </linearGradient>
    <linearGradient id="rail" x1="0" y1="1" x2="1" y2="0">
      <stop offset="0" stop-color="#B47AFF"/><stop offset="0.55" stop-color="#39C6D8"/><stop offset="1" stop-color="#14F195"/>
    </linearGradient>
    <radialGradient id="wash" cx="50%" cy="0%" r="75%">
      <stop offset="0" stop-color="#B47AFF" stop-opacity="0.18"/><stop offset="1" stop-color="#B47AFF" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="mint" cx="82%" cy="25%" r="55%">
      <stop offset="0" stop-color="#14F195" stop-opacity="0.12"/><stop offset="1" stop-color="#14F195" stop-opacity="0"/>
    </radialGradient>
    <pattern id="grid" width="44" height="44" patternUnits="userSpaceOnUse">
      <path d="M44 0H0V44" fill="none" stroke="#B47AFF" stroke-opacity="0.075" stroke-width="1"/>
    </pattern>
  </defs>
  <rect width="1200" height="630" fill="#070B14"/>
  <rect width="1200" height="630" fill="url(#grid)"/>
  <rect width="1200" height="630" fill="url(#wash)"/>
  <rect width="1200" height="630" fill="url(#mint)"/>
  <g transform="translate(84,72)">
    <g transform="scale(0.72)">
      <path d="M32 7 L53.65 19.5 L53.65 44.5 L32 57 L10.35 44.5 L10.35 19.5 Z" fill="url(#plate)" stroke="url(#plate)" stroke-width="7" stroke-linejoin="round"/>
      <path d="M32 8.6 L52.15 20.3 L52.15 43.7 L32 55.4 L11.85 43.7 L11.85 20.3 Z" fill="none" stroke="#B47AFF" stroke-opacity="0.5" stroke-width="1.4"/>
      <path d="M17.5 44.5 C 25 44.5, 25.5 32, 32 32 C 38.5 32, 39 19.5, 46.5 19.5" fill="none" stroke="url(#rail)" stroke-width="4.6" stroke-linecap="round"/>
      <circle cx="17.5" cy="44.5" r="3.1" fill="#8AA2F0"/>
      <rect x="28.2" y="28.2" width="7.6" height="7.6" rx="1.8" transform="rotate(45 32 32)" fill="#B47AFF"/>
      <circle cx="46.5" cy="19.5" r="3.1" fill="#14F195"/>
    </g>
    <text x="46" y="30" fill="#EAF2F6" font-family="Geist, Segoe UI, Arial, sans-serif" font-size="22" font-weight="600">AZIMARA </text>
    <text x="145" y="30" fill="#B47AFF" font-family="Geist, Segoe UI, Arial, sans-serif" font-size="22" font-weight="600">RELAY</text>
  </g>
  <text x="84" y="224" fill="#EAF2F6" font-family="Geist, Segoe UI, Arial, sans-serif" font-size="58" font-weight="600">Non-custodial treasury &amp; payment</text>
  <text x="84" y="290" fill="#B47AFF" font-family="Geist, Segoe UI, Arial, sans-serif" font-size="58" font-weight="600">operations, engineered for</text>
  <text x="84" y="356" fill="#B47AFF" font-family="Geist, Segoe UI, Arial, sans-serif" font-size="58" font-weight="600">accountability.</text>
  <text x="84" y="414" fill="#9FB2C6" font-family="Geist, Segoe UI, Arial, sans-serif" font-size="24">Approval-bound payments, batch payouts, reconciliation and AI-assisted operations on Solana.</text>
  <g font-family="Geist, Segoe UI, Arial, sans-serif" font-size="17" font-weight="500">
    <rect x="84" y="520" width="172" height="44" rx="22" fill="#B47AFF" fill-opacity="0.12" stroke="#B47AFF" stroke-opacity="0.45"/>
    <text x="106" y="548" fill="#B47AFF">Non-custodial</text>
    <rect x="268" y="520" width="96" height="44" rx="22" fill="#152034" fill-opacity="0.7" stroke="#223049"/>
    <text x="290" y="548" fill="#9FB2C6">Solana</text>
    <rect x="376" y="520" width="178" height="44" rx="22" fill="#152034" fill-opacity="0.7" stroke="#223049"/>
    <text x="398" y="548" fill="#9FB2C6">Approval policies</text>
    <rect x="566" y="520" width="190" height="44" rx="22" fill="#152034" fill-opacity="0.7" stroke="#223049"/>
    <text x="588" y="548" fill="#9FB2C6">Relay Intelligence</text>
    <text x="820" y="548" fill="#7C90A8">Dubai · United Arab Emirates</text>
  </g>
</svg>`

fs.mkdirSync(path.dirname(OUT), { recursive: true })
sharp(Buffer.from(svg)).png().toFile(OUT).then(() => {
  console.log('wrote', OUT)
}).catch((err) => {
  console.error('og generation failed:', err.message)
  process.exit(1)
})
