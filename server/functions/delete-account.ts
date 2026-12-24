import { handleDeleteAccount } from '../account'
import { connect } from '../supabase'

declare const Deno: { serve: (handler: (req: Request) => Promise<Response>) => void }
const deps = connect()
Deno.serve((req) => handleDeleteAccount(req, deps))
