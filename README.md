# Oakhouse Kids Screens

Show Google Slides on classroom TVs. The **slides creator** pastes a link, and the **classroom leader** runs the lesson from their phone.

This is a working prototype: it covers loading slides into a room, showing them on any TV, and the phone remote. 

## How it works

| Who | Where | What they do |
|---|---|---|
| Slides creator | `/admin` (password protected) | Pastes a Google Slides link onto a room and clicks **Show on TV**. Clicks **Pull in latest edits** after changing the deck. |
| The TV | `/tv/ROOMCODE` | Shows the slides full screen and plays videos in place. A QR code appears for 12 seconds when a lesson loads. Press ↑ or ↓ on the TV remote to show it again. ← and → change slides, and **OK** plays or pauses a video. |
| Classroom leader | Scans the QR code on the TV | Gets big **Back** / **Next** buttons, **Play / Pause** and **Restart** on video slides, a **Blank the screen** button, the speaker notes, and a strip of thumbnails to jump to any slide (▶ marks video slides). No app or login needed. |

Behind the scenes, the app uses the Google Slides API to turn each slide into a 1600-pixel image and saves the images in Supabase. When a leader taps Next, the TV updates almost instantly through Supabase Realtime. If realtime drops, it checks again every 20 seconds. The TV downloads the whole lesson up front, so slides keep working through a Wi-Fi blip.

## Branding

The app uses the **Oakhouse Kids Brand Guide**:
- **Colors:** the signature yellow, navy, and the wordmark's tomato, tangerine, sky, blue, pine and mint.
- **Logos:** the logos in `public/brand/` were cut from the guide. They include the wordmark, the acorn badge, and the acorn. Swap in the designer's original files anytime, using the same file names.
- **TV welcome screen:** yellow and peach stripes.

**Fonts:** the brand fonts are included in `public/fonts/` as web font files:
- Little Dinosaur Bold for headings
- Sweet Apricot for subheadings
- Narin (Light, Regular, Medium and Bold) for body text

These fonts were downloaded from free font sites and don't include license details. Before the app goes public, confirm the licenses allow web use. The designer of the brand guide would know.

## Scheduling

On **`/admin/schedule`**, paste a deck link and pick a date, a service time and one or more rooms. Then:
- **18 hours before**, the deck is turned into TV images and its Drive videos are copied.
- **30 minutes before**, any edits made since are picked up, and the lesson goes on each chosen TV at slide 1.
- **3 hours after**, it's marked done.

A Supabase scheduled job (`oakhouse-kids-screens-tick`, under Integrations → Cron in Supabase) calls `/api/cron` every 5 minutes. It sends a secret stored in the `settings` table, so nobody else can trigger it. The site's address is saved to `settings` automatically the first time `/admin` loads. `supabase/schema.sql` sets all of this up. The Setup check's **Scheduler** section confirms it's running.

## Videos and animations

**Videos.** Google Slides holds two kinds of video, and both play on the TV in the same spot and size as in the deck:

| In Google Slides | What the app does |
|---|---|
| **Insert → Video → YouTube** (or a YouTube link) | Plays through YouTube's player in privacy-enhanced mode, with YouTube's controls hidden. Needs internet during class. |
| **Insert → Video → Google Drive** (this is how you add a video file from your computer: upload it to Drive first, then insert it) | Right after the slides load, the app copies the file from Drive into its own storage. The creator page shows progress ("Copying videos… 1 of 2 done"). The TV streams it from there, and the next slide's video starts buffering early. |

- **Video options carry over.** Right-click the video in Google Slides → **Video options** → *Start at*, *End at*, *Autoplay when presenting* and *Mute* are all followed. With autoplay off, the leader taps **Play video**.
- **Sharing.** Drive videos must be shared with the app's service account too. If they live in the shared Kids Ministry folder, they already are. If one isn't, the creator page says which slide, and **Try failed videos again** retries after you fix it.
- **File size.** Supabase's free plan allows files up to **50 MB** (roughly 5 minutes of 720p). For longer videos, either upload them to YouTube (unlisted is fine) and insert them from there, or move to a paid Supabase plan, raise the upload limit under **Storage → Settings**, and set `MAX_VIDEO_MB` to match.
- **Format.** Use **MP4** files. `.mov` files may not play on some TVs, and the creator page warns you about them.
- **Sound.** Some TV browsers won't start a video with sound unless someone presses a button on that TV. When that happens, the app plays the video muted and shows a note on the TV. The fix is the **Google TV box / kiosk browser** setup below: most kiosk browser apps have a setting that allows videos to autoplay. Turn it on.
- **Copy time.** Each video is copied in its own request, which can run up to 5 minutes. If very large videos time out, your Vercel plan's function time limit is probably too low, and YouTube is the easier route.

**Animations.** Google doesn't give apps any way to play Slides animations, and that's true for every product like this. The app does the next best thing:
- When a deck loads, it checks which slides have animations and lists them on the creator page, for example "Slides 4, 9 have animations, which won't play on the TV."
- **The fix for creators:** put each reveal on its own slide. Duplicate the slide (Ctrl/Cmd + D) and add the next item. The TV fades smoothly between slides, so it looks like a fade-in, and the leader just taps Next.
- For real motion (a countdown, an animated title), make it a short video and insert it from Drive or YouTube.

## Setup (about 45 minutes, once)

### 1. Supabase (database and image storage)
1. Create a new project at supabase.com. Any Supabase account works, because this app shares nothing with other projects. Copy all three keys in step 3 from this same project.
2. Open **SQL Editor → New query**, paste in all of `supabase/schema.sql`, and click **Run**. This creates the tables, the security rules, realtime, and the `slides` image bucket.
3. From **Project Settings → API**, copy the Project URL, the `anon` key and the `service_role` key.

### 2. Google (reading the slides)
1. In Google Cloud Console, create a project, for example "Oakhouse Kids Screens".
2. Under **APIs & Services → Library**, enable **Google Slides API** and **Google Drive API**.
3. Under **IAM & Admin → Service Accounts**, create a service account. It needs no roles. Then go to **Keys → Add key → JSON** and download the file.
   - If Google Workspace blocks key creation, a Workspace admin has to allow service account keys for this project. The policy is called `iam.disableServiceAccountKeyCreation`.
4. Copy the service account's email (it ends in `iam.gserviceaccount.com`). Share the Kids Ministry slides folder with that email as a **Viewer**. Every deck in the folder will then work.

### 3. Deploy (Vercel)
1. In Vercel, click **Add New → Project** and import the GitHub repo `annaoakhouse/oakhouse-kids-screens`. Leave the framework settings as they are (Next.js).
2. Before clicking Deploy, open **Environment Variables** and add these (see `.env.example`):
   - The three Supabase values.
   - `GOOGLE_SERVICE_ACCOUNT_JSON`: open the downloaded key file and paste its entire contents.
   - `ADMIN_PASSWORD`: the password for the creator page. When the browser asks for a username, anything works.
   - `MAX_VIDEO_MB`: `50`.
   - `NEXT_PUBLIC_SITE_URL`: the site's address. For now, use the address Vercel gives you, like `https://oakhouse-kids-screens.vercel.app`. When you add a short custom domain (for example `screens.oakhousechurch.org`), change this to match and redeploy.
3. Deploy. Open **`/admin/setup`** and sign in. Every part of the setup gets a green check or a red cross with the exact fix. Paste a test deck link at the bottom to confirm Google can open it.
4. When everything is green, go to `/admin` and add your rooms.

To run it locally instead: copy `.env.example` to `.env.local`, fill it in, then run `npm install` and `npm run dev`.

## Setting up each TV

Each room card on `/admin` shows its TV address, for example `screens.oakhousechurch.org/tv/K7M2QX`.

- **TVs with Google TV or Android TV built in (Sony, TCL, Hisense), or a Google TV box:** install a kiosk browser app from the Play Store. Set its start page to the room's TV address and turn on "launch on boot". After that, the TV opens straight to the slides when it's switched on. This is the most reliable setup.
- **Samsung or LG TVs:** open the TV's web browser, type the TV address and bookmark it. On LG, set the browser's startup page to that address. Each Sunday, someone turns on the TV, opens the browser and picks the bookmark. In the TV's settings, turn off the screensaver and auto power-off (often called Eco or Power Saving).
- **Fire TV models:** use the Silk browser in the same way.
- **If a TV's browser is slow or doesn't work:** plug in a $20–40 Google TV box and use the kiosk browser setup above.

Test each TV once: load a deck, scan the QR code, and tap Next a few times.

## Good to know (prototype limits)

- Slides are shown as still images with videos played on top. Animations and Google's own slide transitions don't play (see "Videos and animations").
- Slide images download to the TV up front, so they keep working through a Wi-Fi drop. Videos stream when their slide comes up, so they need the internet.
- Edits made in Google Slides show up only after someone clicks **Pull in latest edits** on `/admin`.
- Anyone who scans the QR code (or has the remote link) can control that room's screen. The code is shown on the TV itself, so that's the person standing in the room. To reset a room's remote link, remove the room and add it again.
- Slide images are stored at public, hard-to-guess web addresses. Treat slides as public: no children's names, photos of kids, or private information.
- Hidden ("skipped") slides in Google Slides are left out.

## Next steps

1. **Drive folder picker:** let creators pick a deck from the Kids Ministry folder instead of pasting a link.
2. **Real sign-in:** creators sign in with their Google accounts instead of a shared password. The same approach as Grove's permission tiers could work.
3. **All-rooms view:** one page that shows what every TV is showing right now.

## Files

```
app/admin/page.js            creator page
app/admin/setup/             setup check (green/red for every setup step)
app/tv/[code]/               TV player (SlideVideo.js plays YouTube and copied Drive videos)
app/r/[code]/                phone remote
app/api/admin/rooms          add, list and remove rooms
app/api/admin/lessons        turn a Slides deck into images and put it on a room
app/api/admin/videos         copy the lesson's Drive videos into storage, one per call
app/admin/schedule/          schedule page
app/api/admin/schedule       add, list, prepare, show and remove scheduled lessons
app/api/cron                 the every-5-minutes scheduler run (lib/schedule.js)
app/api/control              Next / Back / jump / blank / play / pause / restart (checks the remote's secret)
lib/google.js                Google Slides API (slide images, speaker notes, videos, animation check)
lib/videos.js                copies a Drive video into Supabase storage
lib/useRoom.js               live room state for the TV and remote
supabase/schema.sql          database setup
middleware.js                password for /admin
```
