import { handleShare } from '../share'
import { connect } from '../supabase'

declare const Deno: { serve: (handler: (req: Request) => Promise<Response>) => void }
const deps = connect()
Deno.serve((req) => handleShare(req, deps))
