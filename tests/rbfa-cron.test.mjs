import assert from 'node:assert/strict'
import { readFileSync, existsSync, readdirSync } from 'node:fs'
import { test } from 'node:test'

const root = new URL('../', import.meta.url)
test('RBFA automatic schedule and route are removed; keep-alive remains unchanged', () => {
  const config = JSON.parse(readFileSync(new URL('vercel.json', root)))
  assert.deepEqual(config.crons, [{ path: '/api/cron/keep-alive', schedule: '0 4 * * *' }])
  assert.ok(existsSync(new URL('src/app/api/cron/keep-alive/route.ts', root)))
  assert.ok(!existsSync(new URL('src/app/api/cron/rbfa/route.ts', root)))
  assert.ok(!existsSync(new URL('src/services/rbfa-sync.ts', root)))
  const pkg = JSON.parse(readFileSync(new URL('package.json', root)))
  assert.equal(pkg.scripts['rbfa:refresh'], 'node scripts/rbfa-refresh.mjs')
})
test('application contains no paid proxy call or local administrative token import', () => {
  function visit(folder) {
    for (const item of readdirSync(folder, { withFileTypes: true })) {
      const path = new URL(`${item.name}${item.isDirectory() ? '/' : ''}`, folder)
      if (item.isDirectory()) { if (item.name !== 'design-preview') visit(path) }
      else if (/\.(ts|tsx)$/.test(item.name)) assert.doesNotMatch(readFileSync(path, 'utf8'), /api\.scraperapi\.com|SCRAPER_API_KEY|scripts\/lib\/rbfa|\.env\.rbfa-refresh/)
    }
  }
  visit(new URL('src/', root))
})
