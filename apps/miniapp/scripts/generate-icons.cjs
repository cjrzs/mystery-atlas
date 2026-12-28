const fs = require('node:fs/promises')
const path = require('node:path')
const sharp = require('sharp')

// Rasterize official Lucide assets for WeChat, which does not accept inline SVG.
const names = ['book-open', 'search', 'shield-check', 'chevron-right', 'user-round', 'arrow-left', 'notebook-pen', 'users-round', 'network', 'list', 'settings-2', 'lightbulb', 'x', 'bookmark', 'log-out', 'refresh-cw', 'arrow-right', 'check', 'lock-keyhole']
async function main() {
  const root = path.dirname(require.resolve('lucide-static/package.json'))
  const dest = path.resolve(__dirname, '../src/assets')
  await fs.mkdir(dest, { recursive: true })
  for (const name of names) {
    const svg = await fs.readFile(path.join(root, 'icons', `${name}.svg`), 'utf8')
    for (const [tone, color] of Object.entries({ ink: '#17212b', muted: '#66727e', teal: '#087e6d', white: '#ffffff' })) {
      await sharp(Buffer.from(svg.replaceAll('currentColor', color))).resize(64, 64).png().toFile(path.join(dest, `${name}-${tone}.png`))
    }
  }
  console.log('Generated Lucide PNG icons')
}
main().catch(error => { console.error(error); process.exitCode = 1 })
