# Floorimate

**See your new home in 3D before you move in.** Upload a floor plan, add your own furniture from photos, and find out what fits.

Floorimate is a free, open-source web app. Sign in with Google and the AI is included, up to a free limit per person. Or use it without an account, with your own AI key: a free Google AI Studio key is enough to start.

**Open it:** https://junglebabydev.github.io/floorplay/ · **Try the sample:** https://junglebabydev.github.io/floorplay/app/?sample=1

![Floorimate showing a furnished 3-bedroom condo, plan beside 3D view](public/hero.png)

## How it works

Start with one picture:

1. **Floor plan.** Upload a PDF, a brochure page, a photo of a printed plan or a screenshot (a PDF with several pages asks which one) and press **Show it in 3D**. Floorimate traces the walls, doors, windows and rooms, scaled from printed dimensions or room areas, and opens the home in 2D and 3D.
2. **Your furniture** (optional). Press **Add furniture and photos** and add one photo per piece, with the product name if you know it. Floorimate identifies each piece and its size (published dimensions when it recognises the product), then arranges the pieces: rugs and tables in the middle, chairs around the table, everything else against a wall facing into the room, clear of doors and each other.
3. **Photos and videos of the home** (optional, same screen). Floorimate matches each room's floor and wall colours. Videos are sampled into still frames in the browser.

No furniture yet? **Suggest a layout** offers up to three furnished layouts for each empty living room, dining room, bedroom, study and kitchen. It works on your device, without AI or a key. Every piece has a common real size, doors stay clear, and there is a path at least 60 cm wide to every door and piece. Kitchens come as one wall, L, U, two walls or with an island, with cabinets hung above; mark where the water pipe is and the sink goes there. Rooms that already have furniture are left alone.

The first visit shows a furnished sample home to look around, with no key needed. The first upload asks once for an AI key, on the same screen.

Under **Furniture**, one press adds a toilet, basin, shower or bathtub to a bathroom, against a wall and clear of the door. **Kitchen and laundry** does the same for counters, a sink, a hob with oven, a fridge, a dishwasher, wall cabinets, an island, a washer and a dryer: they line up side by side, cabinets hang above the counter, and windows and doorways stay clear. Drag, rotate or resize anything: select a piece, then drag its edges and corners on the plan, or type its exact width, depth and height in the size bar; overlaps, pieces in walls and blocked doors show in red. Select a piece to see the free space on each side of it, on the plan and in the panel, while you drag. A piece you drag meets walls and lines up with the pieces around it (hold Shift to move it freely). To work on several pieces, hold Shift and click them or draw a box around them, or press **Select several**: then move, turn, copy, group or delete them together. Ctrl+C, V, D, A and G work too, and a paste on another floor lands in the same spot. Under **Rooms**, **Copy room** copies a room with its walls, doors, windows and furniture, and the round handle on the plan moves a whole room. Click a wall to type its inside length, or type a length while drawing one: the walls and rooms joined to it follow. **Sizes** writes the size of every room on the plan, **Measure** leaves a tape measure between any two points, and the PDF has a page with every size. **Hide furniture** shows the empty home.

**Real furniture models.** Select a piece, then **Use a 3D file (.glb)** to show a real 3D model instead of the simple shape. It is always stretched to the exact size of the piece, so what fits stays right, and Floorimate says when the model and the size do not match. **Turn the front** turns it a quarter. With accounts switched on, a model can also be made from a photo, in about 4 to 8 minutes.

**Furniture library**: 272 free models at their real sizes. We made the Japanese folding screen and massage table. The other 270 come from [Amazon Berkeley Objects](https://amazon-berkeley-objects.s3.amazonaws.com/index.html) ([CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), made lighter for the web). Add a piece, give a piece you have another look at the same size, or let **Make simple pieces look real** find the closest match for each.

**Floors and walls.** Each room has one of 18 floors (wood, herringbone, tiles, mosaic, terrazzo, stone, grass and more) in any colour. Or use your own picture of a tile, floor or wallpaper, on a floor, on all walls of a room or on one side of one wall. Type how wide the picture is in real life, and it repeats at that size.

The full editor (walls, doors, windows, stairs, rooms, set scale) is there for anything the AI got wrong. **Add a floor** puts up to six floors in one home. Each has its own plan, and a plan traced for a second floor is lined up with the first by the stairs or the walls. **Fit to the walls** on selected stairs widens them until they touch the walls beside them, or drag one side there. **All floors** shows the whole house in 3D. Projects autosave in the browser, save to a file, and export as `.glb`. **File > Earlier versions** goes back to how a home looked before. Floorimate keeps a version about every 10 minutes while you edit and before big changes, and you can save one with a name. They stay in that browser. A five-step guide shows the first time, and again from the File menu.

You can also draw a plan entirely by hand with no AI at all.

## Share it

- **View only.** Sign in and open **View → Share**. Anyone with the link can look around and walk inside without an account. The link includes notes, markers, finishes, models and matching near-photo light. It omits the original plan picture, furniture photos and city. Turn it off or make a new link to disable the old one.
- **Co-design.** Add up to five Google email addresses. Send each person the app address yourself. After sign-in, they can open **Shared with you** homes. **Start editing** loads the latest save. One person can edit at a time. Paid features use the owner’s allowance only with permission. Personal AI keys still work.

- **Notes and markers.** Write a note anywhere on the plan, or mark where sockets, switches, lights, internet or TV points, water pipes and drains go, with a height and a few words. Markers for a wall hold on to the nearest one, and lights line up with the room and each other. They are in the PDF (numbered on a page of their own, with a list), the CAD file (layer MARKERS), the floor plan in View mode, and in links you share.
- **On a phone.** The whole plan can be edited with your fingers. Two fingers zoom and move the plan. Tap something to pick it, then drag it. While you draw, two lines show where the point goes, and it is placed when you lift your finger. To draw an exact wall, type its length and press an arrow. Undo and redo are above the plan, and tapping the open tab folds the tools away.
- **View mode.** A calm, full-screen way to show the finished home to anyone, including older or non-technical family. One panel of big buttons: 3D model or Floor plan, a button per main room (furnished rooms first), Furniture, Room names and Low walls switches that say On or Off, and + / − / Reset instead of gestures. The floor plan is a drawn plan with the furniture, or the original uploaded plan. Open it with the View button; it opens by itself after processing on phones, and `?view=1` links straight to it. **Share** makes a picture, PDF, video tour, 3D model or CAD file, then opens the phone's own share menu, or saves the file where there is none. **Send a copy** copies an address that opens a copy of the home on any device. The home is inside the address itself, so nothing is uploaded; the plan picture, your tile and wallpaper pictures (their average colour stays), furniture photos and real furniture models are left out.
- **Curved walls.** Pick a wall and drag the diamond in its middle, or type how far the middle stands out, up to half a circle. Rooms and the walls joined to it follow. A door or window in a curve gets a flat piece of its own width.
- **Flat wall views.** Pick a room, then **See each wall flat**: every wall as you see it from inside, with doors, windows, furniture close to it, sockets, switches and pipes, and their sizes. Saves as a PDF for a builder. A curved wall is rolled out flat.
- **Roofs.** The **Roof** button in the 3D view shows the whole home from outside: with gables, sloping on every side, one slope, or flat. Set the steepness, how far it runs past the walls, and the color. It follows L and T shapes, and a lower floor that sticks out gets its own roof. Curved and slanted walls get straight roof edges.
- **Sloping ceilings.** Pick a room and choose one slope or two that meet in the middle, with the lowest and highest height. You see it in walk mode and in the flat wall views. A room under another floor can only slope down.
- **Garden pieces.** Trees, bushes, hedges, flower beds, fences, a pool, parasols, loungers, benches, a barbecue, a shed and a car, under **Furniture**, **Garden and outside**.
- **Move furniture in 3D.** Click or tap a piece to pick it, then drag it across the floor. It meets walls and other pieces as on the plan, and Shift moves it freely. A drag on a piece that is not picked turns the view.
- **Sunlight.** The Sunlight button in the 3D view shows where the sun shines in, through the windows and glass doors, for a city, a day and a time. Slide through the day or press play. Turn the red arrow until it points north on your plan. The city list gives the sun of the nearest big city, and buildings and trees outside are not counted. Walk mode shows the same sun, but at night it keeps its normal light. The city is left out of links.
- **Walk inside.** Stand in the home at eye level and walk through it. On a computer: W, A, S, D or the arrow keys, Shift to go faster, and drag or click to look around. On phones: a thumb circle to walk and a drag to look. In a small room the view steps back behind you, through the wall if it must, so a bathroom shows as a room and not as one wall. The **Walls** button has three switches: hide the outside walls and keep the inner ones, walk through walls (on at first; when off, walls, stairs and furniture stop you, but a door always lets you through and furniture never shuts you in), and the step back in small rooms. Doors open as you come near, and stairs take you to the next floor when the home has one. Rooms have ceilings, lights and soft daylight worked out on the device, so walking is free. The **Photo** button turns the view you are standing in into a lifelike picture with the same AI as the renders below: straight away on a computer, after a second tap on phones.
- **Near-photo walking (sample home only for now).** The **Near-photo** button in walk mode shows the home with real light, detailed furniture and reflections, while you walk at normal speed. The light is worked out once per home on a server and then kept in the browser. After a change to the home it says that the view is out of date. See "Near-photo walking" below to switch it on.
- **Lifelike renders.** The Render button in the 3D view turns the current view into a photo-like image with an image model (Gemini or OpenRouter). It keeps the layout and camera, and uses your furniture photos so the render shows your real pieces. About 4 to 7 US cents per render on your key.
- **Walkthrough video.** A fly-around of the home, then every room at eye level, recorded in the browser in 1920 × 1080 (MP4 where the browser supports it, otherwise WebM). With All floors on, it covers the whole house, floor by floor. Room shots use matching saved near-photo light when enabled, including the sample home. If a door blocks the camera, that shot uses standard lighting with the door hidden. Room shots also use standard lighting if furniture is hidden, a roof is shown, ceilings slope, or saved light is unavailable. Recording never orders new light and costs nothing.
- **Plan for movers (PDF).** The plan with every piece numbered, room names and areas, a scale bar, and a list of what goes where with sizes.
- **CAD drawing (DXF).** Walls, doors with swings, windows, rooms and furniture on separate layers, in millimetres. Opens in AutoCAD, SketchUp, LibreCAD and most CAD tools.
- **Image (PNG)** of the 3D view, and the **3D model (GLB)**.

**Pro (coming soon)** removes the "Made with Floorimate" mark from the screen and from images, renders, videos and PDFs. Until checkout is live, every feature is free with the mark. The payment provider is not chosen yet; `src/app/pro.ts` has the switch (`PRO.checkoutLive`) and a `setLicenseVerifier` hook for the licence check.

## Use it inside ChatGPT or Claude

Floorimate is also an **MCP App**: add it as a connector and the chat model does the AI work with your own ChatGPT or Claude subscription, no API key needed. Share a floor plan (and photos of your furniture) in the chat, ask to see it in 3D, and an interactive, furnished 3D home appears in the conversation. You can rotate it, switch to the plan view, drag furniture, go full screen, or open it in the web app.

Connector URL: `https://floorimate-mcp.<your-subdomain>.workers.dev/mcp` (see Hosting the MCP server below).

- **Claude**: Customize, Connectors, Add custom connector, paste the URL, no sign-in. Works on every plan; the free plan allows one custom connector. On Team and Enterprise an owner adds it.
- **ChatGPT** (on the web): Plugins, the plus button, Add custom MCP server, paste the URL, no authentication. OpenAI lists this for Business, Enterprise and Edu workspaces only. For other plans, Floorimate has to be published in OpenAI's plugin directory first.

Then, in a chat: attach your floor plan and say "show this in 3D with Floorimate". Add photos of your furniture to furnish it.

The server is stateless and read-only: it receives the traced plan from the chat model, computes the scale, walls and furniture layout, and returns them. It stores nothing.

### Hosting the MCP server

The server (`mcp/`) runs on Cloudflare Workers. Start on the free plan. It allows about 10 ms of computing per request, and a large, fully furnished home needs about that much, so if big homes fail with error 1102, move to Workers Paid (from $5 a month).

From your own computer, with no GitHub settings to change:

1. Create a free [Cloudflare](https://dash.cloudflare.com/sign-up) account.
2. In this folder, after `pnpm install`, run `pnpm mcp:deploy`. The first time, it opens the browser to sign in to Cloudflare and asks you to pick a `workers.dev` name. That name becomes part of the address, so pick one you want to keep.
3. It prints the address. Add `/mcp` to it and check it with `pnpm mcp:smoke <address>/mcp`.

To redeploy on every push to `main`, someone with admin rights on the repo adds the secrets `CLOUDFLARE_API_TOKEN` (made from the **Edit Cloudflare Workers** template) and `CLOUDFLARE_ACCOUNT_ID` under Settings, Secrets and variables, Actions. Until then the **Deploy MCP server** workflow does nothing.

`mcp/LISTING.md` has the text and answers for submitting it to the Claude and ChatGPT directories. The privacy page they ask for is at `<address>/privacy`.

Locally: `pnpm mcp` runs it on Node at `http://localhost:3001/mcp`, `pnpm mcp:dev` in the Workers runtime, `pnpm mcp:smoke <url>` calls it like a chat host, and `pnpm mcp:host` opens a test chat that renders the 3D view.

## Accounts and AI without a key (set up your own copy)

With a Supabase project connected, the app gets a **Sign in** button (Google), saves homes to the person's account, runs the AI with our key within limits, and lets people delete their account and data. A person's own AI key still works and is never sent to our server. Without the values in step 7, none of this shows and nothing reaches a server.

1. Create a [Supabase](https://supabase.com) project. Pick the region closest to your users.
2. Sign-in: create a Google OAuth client, add it under Authentication, Sign In / Providers, Google, and add the app's address under Authentication, URL Configuration.
3. From this repo, with the Supabase command line tool: `supabase link`, `supabase db push --remote` (without `--remote` it looks for a database on your computer), `supabase secrets set GEMINI_API_KEY=...` (or `OPENROUTER_API_KEY`; use a key with billing, so Google does not use people's pictures to improve its products), then `pnpm build:server` and `supabase functions deploy ai delete-account share --use-api`.
4. Set the limits in the SQL editor. **The AI refuses every request until both are set.** The numbers here are examples:
   ```sql
   -- plan, counted 'ever' or by 'month', homes, photos, renders
   insert into ai_limits values ('free', 'ever', 1, 20, 0), ('pro', 'month', 20, 400, 40);
   insert into ai_budget (monthly_usd) values (20);
   ```
   3D models from photos are separate and stay off until you do the same for them. They run on OpenRouter ([Tencent Hunyuan 3D 3.6](https://openrouter.ai/tencent/hy-3d-3.6), listed at $1.30 to $1.40 each in December 2026), so they also need `supabase secrets set OPENROUTER_API_KEY=...`:
   ```sql
   -- plan, counted 'ever' or by 'month', pieces
   insert into model_limits values ('free', 'ever', 0), ('pro', 'month', 5);
   insert into model_budget (monthly_usd) values (20);
   ```
5. Try it on your computer first: put `VITE_SUPABASE_URL`, `VITE_SUPABASE_KEY` (the publishable key) and `VITE_CONTACT_EMAIL` in `.env.local`, then `pnpm dev`.
6. Sign in once with a Google account that is not on your test user list. Floorimate asks Google only for name, email and profile picture, and [Google lets anyone sign in to such apps](https://support.google.com/cloud/answer/15549945) while the app still says Testing. If it refuses, complete the Branding page and press **Publish app** under Audience.
7. To open it to everyone, read `privacy/index.html`, set the real limits (step 4), then fill in the three values in `.env.production` and push to `main`. They are all public. The landing page then switches to its accounts text and links to the privacy page. The build stops if the contact email is missing. To switch it all off again, empty the values. To stop only the AI, run `update ai_budget set monthly_usd = 0;`.

### Near-photo walking

`render/nearphoto.py` works out the light in a home once, with Blender, and swaps each piece of furniture for a detailed one of the same kind, size and color. The result is one file, and the browser only has to show it.

There are two steps, and the first needs no server:

- `VITE_NEAR_PHOTO=sample` in `.env.production` (set now) shows the button for the sample home only, until someone changes something in it. Its light comes with the app (`public/nearphoto/sample.bin`).
- `VITE_NEAR_PHOTO=on` lets signed-in people have their own home made. This needs a light server. We use [Google Cloud Run](https://cloud.google.com/run), which only runs, and only costs money, while there is a home to work on.

To set up the light server:

1. In the [Google Cloud console](https://console.cloud.google.com), pick or make a project and link billing to it.
2. Set a hard limit. In [Budgets & alerts](https://console.cloud.google.com/billing/budgets), create a budget, choose **Spend cap enforcement**, then this project, the service **Cloud Run**, and an amount for the month. Google then pauses Cloud Run in this project when the amount is reached. An ordinary budget only sends emails. Google counts use before the free monthly use is taken off, and [says the stop can come a little late](https://docs.cloud.google.com/billing/docs/how-to/budgets-spend-caps).
3. Open [Cloud Shell](https://shell.cloud.google.com) and run these. The first time takes a while, because it fetches Blender and the furniture.
   ```
   git clone https://github.com/junglebabydev/floorplay && cd floorplay
   bash render/setup.sh YOUR_PROJECT_ID
   gcloud iam service-accounts keys create ~/light-key.json --iam-account light-starter@YOUR_PROJECT_ID.iam.gserviceaccount.com
   cat ~/light-key.json
   ```
   The key can only start this one job. Still, keep it secret, and delete the file once it is in Supabase (`rm ~/light-key.json`).
4. In Supabase, under Edge Functions, Secrets, add `LIGHT_JOB` (the script prints it) and `LIGHT_KEY` (everything the last command printed).
5. `supabase db push --remote`, `pnpm build:server` and `supabase functions deploy ai delete-account share --use-api`.
6. Set its own limits in the SQL editor. Each home is booked at $0.45, the most one can cost, so the bill for the job stays under this budget:
   ```sql
   -- plan, counted 'ever' or by 'month', homes
   insert into light_limits values ('free', 'ever', 1), ('pro', 'month', 20);
   insert into light_budget (monthly_usd) values (10);
   ```
7. Put `VITE_NEAR_PHOTO=on` in `.env.local` to try it, then in `.env.production` to show it to everyone. This also adds the light server to the privacy page. To stop it at once, run `update light_budget set monthly_usd = 0;`.

Redeploy both the job image and the Edge Functions to enable the progress bar. The spinner stays until the job reports progress.

To move the job to another host, run the same container there (`render/Dockerfile`). It needs `HOME_URL` and `RESULT_URL`. Set `PROGRESS_URL` for progress updates. Then write its `start` in place of `server/cloudrun.ts`.

To make the sample home's file again after a change to that home or to `nearphoto.py` (about 40 minutes on 4 processor threads):

```
pip install -r render/requirements.txt && npm install --global @gltf-transform/cli@4.5.1
python render/prepare.py /tmp/furniture          # fetches about 1.3 GB
npx tsx render/sample.ts /tmp/sample.json        # also prints the new SAMPLE_CODE for src/app/nearphoto.ts
python render/nearphoto.py /tmp/sample.json public/nearphoto/sample.bin /tmp/furniture
```

The detailed furniture is from [Amazon Berkeley Objects](https://amazon-berkeley-objects.s3.amazonaws.com/index.html) (CC BY 4.0, named in walk mode while it shows). The floor pictures and the view outside are from [Poly Haven](https://polyhaven.com) (CC0).

Each account holds up to 100 MB of pictures and 30 homes (`supabase/migrations`). If the AI says it has a problem on our side, look at the logs of the `ai` function in Supabase.

To give one account Pro by hand (no watermark and the `pro` limits), run this in the SQL editor. The person must have signed in once:
```sql
insert into subscriptions (owner, status) select id, 'active' from auth.users where lower(email) = lower('someone@example.com')
on conflict (owner) do update set status = 'active', renews_at = null;
```

Not built yet: payments (nothing fills the `subscriptions` table by itself), emailing files, phone sign-in, and automatic deletion after a set time.

## Bring your own AI

Pick a provider in **Connect AI** and paste a key. Each provider has a model for plans, a cheaper model for photos, and (Gemini and OpenRouter) a model for renders. The defaults come from our evals below.

| Provider | Plans | Photos | Renders |
| --- | --- | --- | --- |
| **Google Gemini** (default, free tier except renders) | `gemini-3.8-flash` | `gemini-3.5-flash-lite` | `gemini-nano-banana-3` |
| OpenRouter | `google/gemini-3.8-flash` | `qwen/qwen3-vl-235b-a22b-instruct` | `google/gemini-nano-banana-2.1` |
| Anthropic | `claude-opus-5-5` | `claude-haiku-5-5` | not available |
| OpenAI | `gpt-5` | same | not available |
| Local or custom | any vision model on an OpenAI-compatible server (Ollama, LM Studio, vLLM). Start Ollama with `OLLAMA_ORIGINS` set so the page can reach it. | | |

### Which models work (our evals, November 2026)

We ran Floorimate's real prompts against 23 models on OpenRouter: a real 3-bedroom brochure plan scored against a hand trace (walls, rooms, doors and windows; 1.00 is perfect), 10 furniture photos with known product sizes, and 8 frames from a walkthrough video.

| Model | Plan score | Cost per plan | Furniture |
| --- | --- | --- | --- |
| Gemini 3.8 Flash | **0.77** | $0.023 | not run |
| Claude Opus 5.5 | 0.73 | $0.072 | all correct, sizes within 1% |
| Claude Sonnet 5.5 | 0.68 | $0.10 | not run |
| Claude Haiku 5.5 | 0.43 | $0.002 | all correct, within 5% |
| Best open models (Gemma 4 26B, Nemotron 3.5 Super VL) | 0.25 | $0.002 to $0.006 | Gemma all correct, within 9% |
| Qwen3-VL 235B (open) | 0.15 | $0.008 | all correct, within 4%, $0.0004 a photo |

Plans need a strong model; photos do not. Seven open models took over 5 minutes or failed on the plan, and the free OpenRouter endpoints were rate-limited. For renders, OpenRouter has no open-source image models; Gemini image models (the evals ran before `gemini-nano-banana-3` came out) kept the layout and used the furniture photos. One plan was tested, so treat the plan scores as a guide.

In December 2026 Gemini 3.8 Flash read 11 more plans (printed, scanned with handwriting, and a phone photo), five of them several times. Walls and rooms came out well on all of them. It still misses or adds a few doors and windows on crowded plans, and two reads of the same plan can differ, so check them after an import.

Costs are from November 2026. Google doubles the price of Gemini 3.8 Flash on January 1, 2027 ([pricing](https://ai.google.dev/gemini-api/docs/pricing)), so a plan then costs about $0.046 and a furnished home about 6 US cents.

**Privacy.** Keys are stored only in your browser (localStorage), and so are projects (IndexedDB) unless you sign in to an account. With your own key, AI requests go directly from your browser to the provider you chose. On Google's free tier, Google may use what you send to improve its products, and people may review it. Keys with billing are not used that way. ([Google's terms](https://ai.google.dev/gemini-api/terms)) Use **Forget keys** on a shared computer.

**Want to use your ChatGPT or Claude subscription instead of a key?** Use Floorimate inside ChatGPT or Claude (above). In the web app itself, subscriptions cannot be used: Anthropic does not allow Claude subscriptions in third-party apps, and OpenAI's Sign in with ChatGPT is limited to partner apps.

## Develop

Requires Node 22 and pnpm.

```bash
pnpm install
pnpm dev        # http://localhost:5173 (landing) and /app/
pnpm test       # unit tests (vitest)
pnpm typecheck
pnpm build      # static site in dist/
pnpm build:server  # Supabase functions, in supabase/functions/
```

The build is a static site with a relative base, so `dist/` can be hosted anywhere. GitHub Pages deploys it from `main` (see `.github/workflows/pages.yml`).

### Layout

| Path | What lives there |
| --- | --- |
| `src/core` | The plan model, geometry (areas, wall openings, clashes, snapping), AI-trace normalisation and the sample home. No UI or three.js. |
| `src/ai` | Provider clients, prompts, JSON schemas and validators for the three AI jobs: trace a plan, identify furniture, read a room's finish. |
| `src/three` | Plan to three.js: walls with openings, doors, windows, procedural floor textures, parametric furniture, `.glb` export. |
| `src/app` | The React app: store, 2D plan editor (SVG), 3D view (react-three-fiber), panels and settings. |
| `mcp` | The MCP App for ChatGPT and Claude: server (`server.ts`, `home.ts`), the in-chat view (`widget/`), Worker and Node entries, a test host. |
| `server`, `supabase` | Accounts, off by default: the two server functions, and the database with its access rules. |
| `index.html` | The landing page. |

`src/core`, `src/ai` and `src/three` are framework-free so they can be reused, for example in an MCP App.

## Roadmap

- Desktop builds (Tauri) for offline use with local models.
- Reading bathroom fixtures and kitchens from the plan, more furniture shapes, multi-storey homes.

## Licence

MIT. See [LICENSE](LICENSE). The bundled sample home is traced from a real condo plan; the developer's brochure image is not included.
