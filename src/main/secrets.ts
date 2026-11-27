import { app, safeStorage } from 'electron'
import { promises as fs } from 'fs'
import { join } from 'path'

/**
 * API keys are encrypted with the OS keychain (DPAPI on Windows, Keychain on macOS, libsecret on Linux)
 * and only ever decrypted in the main process. The UI can set or clear a key and ask whether one exists,
 * but can never read it back.
 */
export type SecretName = 'anthropic' | 'deepl' | 'flash' | 'github'

const file = (): string => join(app.getPath('userData'), 'secrets.json')

async function readAll(): Promise<Record<string, string>> {
  try {
    return JSON.parse(await fs.readFile(file(), 'utf8')) as Record<string, string>
  } catch {
    return {}
  }
}

export async function setSecret(name: SecretName, value: string | null): Promise<void> {
  const all = await readAll()
  if (!value) delete all[name]
  else {
    if (!safeStorage.isEncryptionAvailable()) throw new Error('Secure storage is not available on this system.')
    all[name] = safeStorage.encryptString(value.trim()).toString('base64')
  }
  await fs.writeFile(file(), JSON.stringify(all, null, 2), { mode: 0o600 })
}

export async function getSecret(name: SecretName): Promise<string | null> {
  const all = await readAll()
  if (!all[name]) return null
  try {
    return safeStorage.decryptString(Buffer.from(all[name], 'base64'))
  } catch {
    return null
  }
}

export async function hasSecret(name: SecretName): Promise<boolean> {
  return (await readAll())[name] !== undefined
}
