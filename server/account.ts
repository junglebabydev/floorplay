// Delete my data: removes the person's pictures, then the account, which takes the homes with it.
import { bearer, fail, preflight, reply } from './reply'

export interface AccountDeps {
  userOf: (token: string) => Promise<string | null>
  /** Up to 100 picture paths in the person's folder. */
  listFiles: (user: string) => Promise<string[]>
  removeFiles: (paths: string[]) => Promise<void>
  removeUser: (user: string) => Promise<void>
}

export async function handleDeleteAccount(req: Request, deps: AccountDeps): Promise<Response> {
  if (req.method === 'OPTIONS') return preflight()
  if (req.method !== 'POST') return fail(405, 'Use POST.')
  const token = bearer(req)
  const user = token ? await deps.userOf(token) : null
  if (!user) return fail(401, 'Sign in again, then delete your account.', 'auth')
  try {
    // The account goes last: if a picture cannot be removed, the person can still sign in and try again.
    let last = ''
    for (let paths = await deps.listFiles(user); paths.length; paths = await deps.listFiles(user)) {
      if (paths[0] === last) throw new Error('Pictures were not removed.')
      last = paths[0]
      await deps.removeFiles(paths)
    }
    await deps.removeUser(user)
    return reply(200, { result: true })
  } catch (e) {
    console.error('[delete-account]', (e as Error)?.message)
    return fail(500, 'Your data could not be fully deleted. Try again.')
  }
}
