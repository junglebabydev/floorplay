# Sharing a home: view-only links and co-design

## Intent

The owner of a home can share it in two ways.

- View only: friends look at it and walk in it, in near-photo quality when the home has it.
- Co-design: a spouse, partner or housemate edits it, with or without the right to spend the owner's allowance.

Decisions marked (open) were picked by the coordinator, not yet by Harald. Keep each one in a single place so it is easy to change.

## Not goals

Live editing by two people at once. Comments. Email sent by the app. Roles other than viewer and co-designer. Payments.

## View-only link (open: secret link, no sign-in)

- The owner is signed in and the home is saved to the account. One link per home. The owner can turn it off, and can make a new one (the old one stops working).
- The link is `<app>#v=<token>`. The token is 32 random bytes, base64url. Keep it in the URL fragment. The database stores only its SHA-256.
- A new Edge Function `share` takes `{ token }` by POST with no sign-in. It returns the home and short-lived (1 hour) signed URLs for the files that home uses, and nothing else. Unknown or turned-off tokens get the same 404.
- The server removes before sending: the plan picture, furniture photos, the city (`sun.city` or similar; keep north). The server does this, not the browser. Notes and markers stay.
- It sends floor and wall pictures, the owner's own 3D furniture models, and the saved near-photo light.
- The viewer sees View mode and walk mode only. No editing, AI, ordering of near-photo, sign-in prompts, or anything that costs money. The store refuses edits while viewing. A viewed home is never written to this browser's storage or to any account, and never replaces or appears among the viewer's own homes.
- The `#p=` link (an editable copy) stays as it is. In the Share panel call it "Send a copy".

## Co-design

- The owner adds a person by Google email address (stored lower case) and can remove them. At most 5 per home. The app sends no email: the owner copies the app's address and sends it.
- When that person signs in, the home is in their list, marked "Shared with you". Only a confirmed email from `auth.users` counts. Never trust an email from the request body.
- A co-designer can read and change the home, and add and remove its pictures. They cannot delete the home, share it, change its owner or id, or see any other home.
- Removing a person takes away access at once on the server. Their browser drops its local copy the next time it notices. It must never save the shared home as their own home.
- Every account query that reads, saves or deletes a home filters by owner as well as id.
- The 30-home and 100 MB caps count against the owner. A co-designer's upload is checked against the owner's storage.

## One editor at a time (open)

- A home with co-designers has one edit lock: who holds it (user id, shown email, one id per browser tab) and when it expires. Heartbeat every 20 seconds, expires after 60.
- The database enforces it: an update of the home, and file changes for it, fail while someone else (other user or other tab) holds an unexpired lock, and fail for a co-designer who holds no lock. An owner with no co-designers is not affected.
- Everyone else sees "<email> is editing" and a read-only home that refreshes when the editor saves. When the lock is free they get "Start editing", which takes the lock and loads the newest saved version first.
- Release the lock when leaving the home, signing out or closing the tab.
- A save is a conditional update on the version last seen, so two saves cannot overwrite each other. The loser is told, and nothing is silently dropped.

## Paid features

Paid means a job booked with our keys: `ai`, `model`, `light`.

- Each co-designer has `can_spend`, off by default. Only the owner changes it.
- For a shared home the app sends `home: { owner, id }` with every job and job check. The server checks that the caller is a co-designer of that home with `can_spend`, then books against the **owner's** allowance. Without it the server refuses, and books nothing against anyone.
- With `can_spend` off, the app offers no paid button that uses our keys on that home. A co-designer's own AI key still works, because it spends their money only.
- Check membership and permission again on every job check, so removal takes effect.
- Without `home`, behaviour is exactly as today. A `home` whose owner is the caller behaves as today.

## Near-photo light

Today the saved light lives only in the owner's browser. When a home is shared, upload the current light to the home's storage folder (file kind `light`, name carries the look code), replacing an older one. Also upload when new light arrives for a home that is already shared. Viewers and co-designers use it when its look code matches the home. Otherwise they get normal walk mode. If it does not fit the storage cap or file size limit, tell the owner, and sharing still works.

## Constraints

- A new migration only. Never edit a pushed one. Row level security on every new table, no rights for `anon`.
- Everything stays off without `VITE_SUPABASE_URL` and `VITE_SUPABASE_KEY`.
- No new dependency.
- `src/core`, `src/ai`, `src/three` stay free of React.
- Privacy page or text that says homes are private must stay true.
- README "Accounts" section: add the new function to the deploy command and `supabase/config.toml`.

## Approaches considered

- View access: secret link (chosen, open) or named emails with sign-in (more private, more work for friends).
- Editing together: one editor at a time (chosen, open) or live merge (means rebuilding how homes are saved).
- Paid use: owner's allowance with a per-person switch (chosen) or each co-designer's own allowance (does not match "with or without paid features").
