// Starts the light job on Google Cloud Run. This is the only file that knows about Google's servers: to move the
// job somewhere else, write another `LightServer` and connect it in supabase.ts.
import type { LightServer } from './light'

/** The parts we use of the key file Google gives for a service account. */
interface ServiceKey { client_email: string; private_key: string }

const base64url = (b: Uint8Array | string) => btoa(typeof b === 'string' ? b : String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')

async function accessToken(key: ServiceKey, signal: AbortSignal): Promise<string> {
  const now = Math.floor(Date.now() / 1000), aud = 'https://oauth2.googleapis.com/token'
  const claims = { iss: key.client_email, scope: 'https://www.googleapis.com/auth/cloud-platform', aud, iat: now, exp: now + 600 }
  const text = `${base64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }))}.${base64url(JSON.stringify(claims))}`
  const der = Uint8Array.from(atob(key.private_key.replace(/-----[^-]+-----|\s/g, '')), (c) => c.charCodeAt(0))
  const signer = await crypto.subtle.importKey('pkcs8', der, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign'])
  const signature = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', signer, new TextEncoder().encode(text))
  const body = new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${text}.${base64url(new Uint8Array(signature))}` })
  const res = await fetch(aud, { method: 'POST', body, signal })
  if (!res.ok) throw new Error(`Google sign-in ${res.status}`)
  return ((await res.json()) as { access_token: string }).access_token
}

/** `job` is its full name: projects/<project>/locations/<region>/jobs/<job>. */
export function cloudRun(job: string, keyFile: string): LightServer {
  const key = JSON.parse(keyFile) as ServiceKey
  return {
    async start(home, result, progress, signal) {
      let token: string
      try { token = await accessToken(key, signal) } catch (e) {
        console.error('[light] Google', (e as Error)?.message)
        return false // it never got as far as the job
      }
      const env = [{ name: 'HOME_URL', value: home }, { name: 'RESULT_URL', value: result }, { name: 'PROGRESS_URL', value: progress }]
      const res = await fetch(`https://run.googleapis.com/v2/${job}:run`, {
        method: 'POST', signal, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: JSON.stringify({ overrides: { taskCount: 1, containerOverrides: [{ env }] } }),
      })
      if (!res.ok) console.error('[light] Google', res.status, (await res.text()).slice(0, 300))
      return res.ok
    },
  }
}
