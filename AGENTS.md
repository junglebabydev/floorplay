# Agents guide: Floorimate

A static web app (Vite, React 19, TypeScript, three.js via react-three-fiber, Tailwind v4). AI calls go from the browser to the user's provider with the user's key. An optional Supabase backend (accounts, saved homes, AI with our key) is built but off unless `VITE_SUPABASE_URL` and `VITE_SUPABASE_KEY` are filled in (`.env.production` for the live site).

## Commands

- `pnpm install`, `pnpm dev`, `pnpm build` (static output in `dist/`, relative base)
- `pnpm test` (vitest, Node environment), `pnpm typecheck`
- Run both before pushing. CI runs typecheck, tests and build on every push and PR.

## Where things live

- `src/core`: plan model and pure geometry. Units are metres; plan x grows right, y grows down; 3D world is (x, 0, y) with Y up. Furniture rotation is degrees clockwise from above, 0 means the front faces +y.
- `src/ai`: provider clients (`client.ts`), provider list (`providers.ts`), prompts, schemas and validators (`tasks.ts`). Anthropic goes through the official `@anthropic-ai/sdk` with `dangerouslyAllowBrowser` by design (user-held keys); other providers use `fetch`. Schemas must stay within what Anthropic structured outputs, OpenAI strict mode and Gemini all accept: every object `additionalProperties: false` with all keys required, nullables as `anyOf` with null, no numeric or length constraints.
- `src/ai/render.ts`: lifelike renders through an image model (Gemini or OpenRouter only). `tier: 'photo'` on a JSON request uses the provider's cheaper `photoModel`.
- `src/core/drawing.ts` turns a plan into 2D primitives shared by the PDF (`src/app/exports.ts`) and DXF (`src/core/dxf.ts`, R12, millimetres, y up) exports.
- `src/core/cameras.ts` (room camera presets) and `src/core/plansvg.ts` (the finished floor plan as SVG) back View mode, `src/app/components/ViewMode.tsx`.
- `src/core/walk.ts` (where a person can stand, sliding along walls when they are solid) and `src/core/light.ts` (soft daylight per surface point, pure and tested) back walk mode, `src/app/components/WalkMode.tsx`. `src/three/interior.ts` builds the home with ceilings and the light baked into vertex colours. Its canvas draws on demand: call `walker.wake()` after changing anything a frame depends on. `src/core/smallroom.ts` steps the camera back behind the person in small rooms (`sceneRegistry.standing` is the person, the camera may be behind them) and says which wall to cut away. `src/core/outside.ts` finds the outside walls that can be hidden.
- Near-photo walking (off unless `VITE_NEAR_PHOTO=sample`, sample home only): `src/three/bakescene.ts` describes a home for the light job, `render/nearphoto.py` works out its light with Blender and packs one file, `src/three/nearphoto.ts` shows it. `src/core/nearphoto.ts` (`lookCode`) says whether saved light still fits the home: anything new that changes how a home looks inside must go in there. The job treats the home as untrusted (`check`). Collisions, doors and stairs still come from `interior.ts`.
- `src/core/floors.ts`: homes with several floors. The open floor is the project's own `walls`, `rooms`, `furniture` and so on; the others wait in `otherFloors`. All floors share plan coordinates. Use `floorsOf(p)` for the whole home, `openFloor` to switch, and `laterOnThisFloor()` (store) for an edit made after an `await`, because the person may have switched floor. Use `withAllStairs(p)` where stairs matter: a flight drawn on one floor also opens the next. `storeysOf(p)` places the floors above each other for walk mode and the whole-house view.
- `src/core/clearance.ts`: the free space on each side of a piece, shown on the plan and in the Furniture panel when it is selected.
- `src/core/resize.ts`: dragging the edges and corners of a piece on the plan. `components/SizeFields.tsx` has the boxes for typed sizes (use `SizeInput` for any size in cm) and the size bar over the plan and the 3D view.
- `src/core/move.ts`: snapping while pieces are moved, and moving, turning, copying and grouping several (`group` on a piece). `src/core/moveroom.ts`: copying or moving a whole room; walls shared with another room stay, and walls that land on each other become one.
- `src/core/measure.ts`: the inside length of a wall and changing it (joined walls, rooms and openings follow), the sizes drawn along rooms (`planSizes`), and the tape measure (`measures` on a floor). Inside sizes run from wall face to wall face.
- `src/app/arrange.ts`: what the keyboard, the plan and the panels do with the picked pieces or room. The selection is one thing, or `{ type: 'pieces', ids }` for several; use `pickedIds` to read it.
- `src/core/stack.ts`: a TV over a cabinet stands on it (`elevation`), moves with it and comes down when it leaves. The store runs it on every edit and when a home is opened.
- `src/core/fixtures.ts`: bathroom, kitchen and laundry pieces. `GROUPS` says which rooms they go in and the space in front of them; `runSpots` lines kitchen pieces up. A new fixture kind needs a group, a plan symbol or name (`drawnAsSymbol`) and a generator in `furniture.ts`. The hosted `ai` function must be redeployed before it recognises a new kind.
- Real furniture models: `FurnitureItem.model` names a .glb kept apart from the home (`src/app/models.ts`: this browser, project files, accounts) and stretched to exactly w x d x h (`src/core/modelfit.ts`). `src/three/models.ts` reads and slims any .glb and trusts nothing in it; `modelstore.ts` holds the loaded ones, and `buildFurniture` uses the simple shape until a model is there. Loaded geometry is shared (`userData.shared`): clone it before changing it. Use `src/core/pieces.ts` for furniture on every floor.
- Models from photos: `src/ai/model3d.ts` (Tencent Hunyuan 3D on OpenRouter) runs only on our server (`server/model.ts`), because OpenRouter does not answer web pages for it. It has its own allowance and budget (`model_limits`, `model_budget`), apart from the other AI.
- `src/core/suggest.ts`: suggested layouts for empty rooms, by rules and without AI. `RECIPES` lists the layouts per kind of room; `roomspace.ts` has the checks every piece must pass (walls, doors, windows, a 60 cm path to every door and piece). `components/SuggestLayouts.tsx` is the screen.
- `src/core/kitchen.ts`: suggested kitchens, runs of counter on one to three walls. `src/core/runs.ts` (`joinsOf`): which kitchen pieces touch, worked out from their positions when drawing, so counters look like one worktop. Pass it to `buildFurniture` wherever furniture is built.
- `src/three`: framework-free builders. `scene.ts` builds openings, floors and stairs; `walls.ts` builds walls, painted per side by `src/core/paint.ts` (side colour, else the room's `wallColor`, else plain); `furniture.ts` has one generator per furniture kind, facing +Z with the bottom at y = 0.
- `mcp`: the MCP App for ChatGPT and Claude. `home.ts` turns what the chat model traced into a project (pure, tested); `server.ts` registers the `show_home` tool and the `ui://` view; `widget/` is the in-chat view (single-file build via `pnpm build:mcp`); `worker.ts` (Cloudflare) and `node.ts` (local) serve it through `http.ts`; `pages.ts` is its home and privacy page. Keep the tool stateless and read-only, and keep the privacy page true. Cloudflare's free plan allows about 10 ms of computing per request, so keep `buildHome` fast (`arrangeFurniture` and `findClashes` are most of it).
- `src/app/pro.ts`: Pro switch and licence hook. Free exports get the "Made with Floorimate" mark (`watermark.ts`). `video.ts` records the walkthrough with MediaRecorder; `actions.ts` gates exports.
- `src/app/pipeline.ts`: `readPlan` (plan to 3D home, used by `components/Start.tsx`) and `addDetails` (room photos and furniture for an open home, used by `components/AddDetails.tsx`). Uploads must survive a cancel or a failed request.
- `src/app/pdf.ts` and `components/PlanDrop.tsx`: a PDF plan becomes a PNG on the device (PDF.js, loaded only when a PDF is chosen), then follows the same path as a picture. Add plan uploads through `PlanDrop`.
- `server`: Supabase Edge Functions, bundled by `pnpm build:server`. `ai.ts` runs only the fixed jobs in `src/ai/tasks.ts` and books each one through the `reserve_ai` SQL function first. `supabase/migrations` holds the tables and access rules, tested in `server/accounts.test.ts`. Never edit a migration that has been pushed to a live project; add a new one.
- `src/app/cloud.ts`: the app's side of accounts. `src/ai/hosted.ts` sends jobs to our server only when the person has no key of their own.
- `src/app`: React UI. State is one zustand store (`store.ts`); every edit goes through `update(fn, key)` so undo works and drags merge into one step.

## Rules

- Keep `src/core`, `src/ai` and `src/three` free of React so they can be reused (for example in an MCP App).
- Never send keys anywhere except the provider the user picked. User content goes only there, or to our server for a signed-in person. No analytics.
- AI answers are untrusted: validate and clamp them (see `validateTrace`, `validateFurniture`).
- Add a unit test for any geometry or parsing change.
