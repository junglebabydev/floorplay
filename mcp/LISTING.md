# Directory listing: draft

Nothing here has been submitted. Deploy the server and try it in a real chat first; both directories ask you to confirm that.

## Text

- **Name**: Floorimate
- **One line**: See your floor plan as a furnished 3D home, right in the chat.
- **Description**: Share a floor plan and Floorimate builds it in 3D, to scale, inside the conversation. Add photos of your furniture and it places each piece in the right room, then shows what fits and what clashes. Turn the home around, switch to the plan, drag furniture, or open it in the web app. No account needed.
- **Category**: design, home
- **Documentation**: https://github.com/junglebabydev/floorplay#use-it-inside-chatgpt-or-claude
- **Privacy policy**: `<address>/privacy`
- **Support**: https://github.com/junglebabydev/floorplay/issues
- **Sign-in**: none. **Reads or writes**: read only. **Test account**: not needed.
- **Links it opens** (Claude's "allowed link URIs"): `https://junglebabydev.github.io`. You must own every address listed here.

## Why the tool has these hints (ChatGPT)

`show_home` is read-only: it works out a layout from what it is given and returns it. It stores nothing, changes nothing, and contacts nothing outside.

## Tests

Attach a floor plan picture to each of the first five.

| Prompt | Expected |
| --- | --- |
| Show this floor plan in 3D with Floorimate. | `show_home` runs. A 3D home appears with the plan's rooms and doors. |
| (with a sofa photo) Does my sofa fit in the living room? | The sofa is in the living room at a sensible size, and the answer says if it clashes. |
| Put a 160 x 200 cm bed and a 120 cm desk in bedroom 2. | Both pieces are in bedroom 2. |
| (with room photos) Match the floors and walls to these photos. | The rooms in the photos change colour and floor type. |
| Move the desk to the study. | `show_home` runs again and the desk is in the study. |
| What does open plan mean? | Does not run. |
| Draw me a logo for my cafe. | Does not run. |
| Book a plumber for my bathroom. | Does not run. |

## Still needed

- **Claude** ([portal](https://claude.ai/directory/manage), any paid plan): an icon, 3 to 5 PNG screenshots at least 1000 px wide cropped to the 3D view, each with its prompt, and the company name and contact.
- **ChatGPT** ([guide](https://developers.openai.com/plugins/deploy/submission)): a verified person or business in OpenAI's organization settings, the plugin as a ZIP, a video of it working, and icons. To prove the address is yours, run `pnpm exec wrangler secret put OPENAI_CHALLENGE -c mcp/wrangler.toml` and paste their token. The address cannot change between versions, so settle it before submitting.
