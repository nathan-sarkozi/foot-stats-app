// Node 24's native TS support; only resolve the existing contract's extensionless import.
// No application client, .env loader, test fixture or SDK is imported here.
import { registerHooks } from 'node:module'
const contractsUrl = new URL('../../src/utils/rbfa-contracts.ts', import.meta.url).href
registerHooks({ resolve(specifier, context, nextResolve) {
  const resolved = nextResolve(context.parentURL === contractsUrl && specifier === './rbfaDate' ? './rbfaDate.ts' : specifier, context)
  return resolved.url === contractsUrl || resolved.url === new URL('../../src/utils/rbfaDate.ts', import.meta.url).href ? { ...resolved, format: 'module-typescript' } : resolved
} })
export const contracts = await import(contractsUrl)
export const dates = await import('../../src/utils/rbfaDate.ts')
