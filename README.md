# ShuttleCoach

**One camera in. A self-evolving coaching staff out. Self-hosted, with no third-party AI.**

ShuttleCoach is a private, self-hosted team of self-evolving AI badminton coaches. It turns a match video into 3D shuttle
flight, shot speeds and heat zones; four coach agents read it together with each player's memory, debate the week at a
round table and agree a training plan; every night each coach evolves its own playbook from new research and the
player's feedback, behind safety gates; on Telegram the team books a court that is fair to everyone. Every model runs on
one GPU server of our own, built for one Intel Arc Pro B70 (32 GB); the live demo runs the same stack on one NVIDIA L4
cloud VM. No third-party AI API is called, and match video and player data stay on that server.

ASUS UGen AI League 2026 · Battlefield Thunderstorm (ASUS UGen Intel Arc Pro B70 32GB) · Theme: Everyday AI · Team rm-rf-2

**Stage II: the agent runs the app.** Say what you want in the bar at the bottom of any page ("open the match
against CHOU", "game 2 point 5 in 3D", "doubles Saturday evening, need 3", "find a court for Friday evening") and the
agent does it: it opens the page, the rally or the coach, or starts a job whose steps you can watch, and it stops
before anything that books, sends or deletes until you tap. Every user action in the app has an agent path (74 of 74,
[docs/agent_api.md](docs/agent_api.md)). New in Stage II: a dashboard home, 約球 (finding players for a game) with skill
ratings, a live camera mode, server-side highlights with frozen-time orbits, voice input on the station's CPU,
accounts, and a deployment on one NVIDIA L4 (see [What's new in Stage II](#whats-new-in-stage-ii)).

**Live demo:** [34-47-78-51.sslip.io](https://34-47-78-51.sslip.io/). Press *Try the demo* for a demo account with a
sample player's real matches; nothing to sign up for.

## Demo video and deck

[![ShuttleCoach: one camera in, a full coaching staff out. Click to watch the demo on YouTube](docs/media/cover.jpg)](https://youtu.be/IoburYg953w)

| | |
|---|---|
| ▶ **Demo video** (2:59, narrated) | [Watch on YouTube](https://youtu.be/IoburYg953w) · [download MP4 (32 MB)](https://github.com/gino6178/ASUS_hackathon/raw/main/docs/media/ShuttleCoach_demo.mp4) |
| 🖱 **Full walkthrough** (8:43, no narration) | [download MP4 (21 MB)](https://github.com/gino6178/ASUS_hackathon/raw/main/docs/media/ShuttleCoach_walkthrough.mp4): every page operated in order, from opening the app to the agent trace |
| 📑 **Proposal deck** (20 pages) | [PDF](deck/ShuttleCoach_StageI_Proposal_v4.pdf) · [PPTX with animations](deck/ShuttleCoach_StageI_Proposal_v4.pptx) · [PPTX, static images](deck/ShuttleCoach_StageI_Proposal_v4_static.pptx) |

Click the cover to watch the demo (2:59) on YouTube.

### Full walkthrough

Thirteen steps through the running app, each labelled on screen: open the app, analyse a match video, the match
analysis tabs, the auto highlight reel, Rally 3D and the scouting report, the four coaches, asking a coach and the
voice coach, the round table, live mode, the Lab, player memory and messages, finding a court, and the agent trace.

[![Full walkthrough (8:43): click to play or download the MP4](docs/media/walkthrough_poster.jpg)](https://github.com/gino6178/ASUS_hackathon/raw/main/docs/media/ShuttleCoach_walkthrough.mp4)

The video and the walkthrough show the Stage I app; the Stage II additions below are in the live demo. The video's
"100% offline" describes the Stage I design, a single B70 workstation; the live demo is the same self-hosted stack on
one cloud GPU server (no third-party AI APIs; the data stays on that server).

## What's new in Stage II

- **The agent runs the app.** A bar at the bottom of every page (and the full chat at `#/chat`) takes typed or spoken
  requests in Traditional Chinese or English. Rules in code route a message first ([agent/src/agent/router.js](agent/src/agent/router.js));
  only what they cannot settle goes to the local model. A reply can carry actions the app carries out: open a page,
  a match, a rally in 3D or a coach; filter a list; start the tour; switch the sample player; remember a note; export
  the shots; turn the live camera on or off. The request also carries where the player is, so "this rally" and "next
  rally" mean what is on screen. Longer requests become jobs whose steps show as they run: 約球, a court search, this
  week's plan, a score, a coach's answer. A job that books or confirms waits for the player's tap.
- **Dashboard.** The home page: rating, the last match's numbers, the next game, this week's plan, and a rating trend.
- **約球 (find a game).** "週六晚上雙打 缺3個": the agent parses the request in code, ranks the members of a demo club
  (20 simulated players around Taipei) by how likely each is to say yes, asks them in rounds, picks the time most of
  them accept and waits for the player's OK. After the game the player enters the score. Members are simulated;
  nobody real is ever messaged ([agent/src/play/](agent/src/play)).
- **Skill ratings with uncertainty.** TrueSkill / OpenSkill style (μ, σ), singles and doubles, from the sample matches
  and every entered score; provisional until 5 games ([agent/src/skill.js](agent/src/skill.js)).
- **Find a court.** The booking agent now also runs from the app: it searches the sports centres, offers the free
  times as buttons and holds the one the player picks, then stops before the final confirm.
- **Live camera.** The phone or webcam sends frames to the perception worker over a WebSocket; the court is fitted
  first (a frame must pass the court gate several times in a row, with MapAnything's floor horizon when the line fit
  is unsure), then rallies are tracked as they happen.
- **Highlights on the station.** The best smashes of a match as slow-motion clips, each with a frozen-time orbit or a
  zoom, made by the highlights worker on the station.
- **Voice on the station's CPU.** The mic button records a clip; Meta's Omnilingual ASR (CTC 1B) turns it into words
  on the station's CPU, and the clip is deleted once read ([agent/src/media/asr.js](agent/src/media/asr.js)).
- **Safety checks.** Llama Guard 3 1B on the CPU checks what the player writes and what a model replies before it is
  shown ([agent/src/safety/](agent/src/safety)). The guard's own log keeps only the verdicts; the agent trace does keep
  some text, and who can read it is in [Security and operations](#security-and-operations).
- **Retrieval.** The coaches cite passages from the BWF Laws, the Taiwan FDA food composition data, the drill
  library, the playbooks and the research findings: BM25 and Qwen3-Embedding merged, then Qwen3-Reranker
  ([agent/src/rag.js](agent/src/rag.js)).
- **Accounts.** Sign up and sign in on the station (scrypt hashes, an HttpOnly session cookie), optional Facebook or
  Instagram sign-in, and "Delete my data". Facebook Messenger can carry the same coaching staff as Telegram once a
  Page is set up (off by default).
- **A new front page.** Video backgrounds, an animated chat and a request box that opens the demo and runs the
  request ([web/public/welcome.html](web/public/welcome.html), built on the
  [taste-skill](https://github.com/leonxlnx/taste-skill) kit, MIT).
- **Ported from Serve.** The router, the Messenger channel, the guards, voice, the demo club, the highlights pipeline
  and the CPU decision model come from [Serve](https://github.com/gino6178/serve-meta-hackathon) (MIT, the same
  author); each file says what it took.

## Features

### 1 · Match analysis and 3D replay

Drop in match footage; the station calibrates the court, tracks the shuttle in 2D and lifts every trajectory into 3D.
Each rally becomes a 3D replay with shot type, speed, height and landing spot, beside the original video.

![Rally 3D view: the match video beside the 3D replay of the same rally](docs/media/gif/rally_3d.gif)

### 2 · Four coach agents

Four specialists read the same match, each in its own area, with the player's memory. Every number on screen is
computed by code; the coach explains it.

| Coach | Area | In the demo |
|---|---|---|
| **Coach Lin** | Tactics | The zone that cost the most points: rear forehand, 7 of 24 winners conceded |
| **Coach Kai** | Technique | Every shot graded A / B / C from its 3D flight |
| **Coach Ren** | Fitness | Which muscles to train on a 3D body; adapts to a sore right knee from memory |
| **Coach Ada** | Data | The opponent's habits under pressure: after a lift or clear, smashes 38% |

<p>
  <img src="docs/media/gif/coach_lin.gif" alt="Coach Lin: heat map with the rear forehand zone circled" width="49%">
  <img src="docs/media/gif/coach_kai.gif" alt="Coach Kai: every shot graded from its 3D flight" width="49%">
</p>
<p>
  <img src="docs/media/gif/coach_ren.gif" alt="Coach Ren: 3D body with the muscles to train" width="49%">
  <img src="docs/media/gif/coach_ada.gif" alt="Coach Ada: the opponent's replies after a lift or clear" width="49%">
</p>

### 3 · Round table

The coaches debate the week live on the local model. Each argues for one priority from its own facts; the fitness
coach checks every request against the player's memory and challenges one that clashes. The head coach rules by
fixed priorities (health first, then the points at stake) and writes four measurable goals and a 7-day plan. Every
turn passes the number verifier.

![Round table: the conflict card, the head coach ruling and the plan](docs/media/gif/round_table.gif)

### 4 · Ask any coach

Type or speak a question. A verifier checks every figure against the match data or the cited study before the reply
is shown. How long it takes depends on who answers (see [Measured on the live demo](#measured-on-the-live-demo)):
a request the rules in code settle comes back in tens of milliseconds; a coach's answer written by the local model
(Qwen3-8B on the live demo's L4), with the safety check, takes several seconds.

![Ask a coach (Stage I prototype, Qwen3-4B): local model reply in 0.76 s, every figure verified](docs/media/gif/ask_coach.gif)

### 5 · Voice coach and auto highlights

Ask by voice (Stage I: Whisper in the browser; Stage II: Omnilingual ASR on the station's CPU). The highlight reel picks a player's best rallies from the
labels (outright winners, rally length, smash finishes, pressure points) and renders them like a broadcast: the camera
follows the shuttle, ramps into slow motion and pushes in on the winning shot, then freezes on the winner. The reel is
recorded in the browser as a 9:16 or 16:9 video with a caption, ready to post; it never leaves the device until the
player shares it.

![Auto highlight reel: the top five rallies, played with slow motion on the winning smash](docs/media/gif/auto_highlights.gif)

### 6 · Live mode

Between points, a short brief from the coaches; notes appear when a pattern shows up. The live replay streams
recorded rallies as if live; the live camera (Stage II) analyses a phone or webcam on the court as you play.

### 7 · Self-evolving coach agents

The coaches are not fixed prompts: each one is an agent that evolves its own playbook. Every night a research agent
searches OpenAlex, arXiv and Semantic Scholar and adds findings to the knowledge base; each coach reflects on the
player's feedback and the drafts its verifier rejected, and proposes a new version of its playbook, used from the next
reply. A change is adopted only if it cites a study, passes the safety
check and does not regress on the coach's test questions. Anything about health waits for a human coach, who can
decline it; every version can be rolled back.

![Every night each coach agent evolves its own playbook: research, reflect, propose, gate, adopt v+1](docs/media/gif/evolution_loop.gif)

<p>
  <img src="docs/media/gif/research.gif" alt="Knowledge base: findings from the nightly research agent" width="49%">
  <img src="docs/media/gif/safety_gate.gif" alt="Safety gate: health changes need a human coach" width="49%">
</p>

### 8 · 24-hour coach on Telegram

Between sessions the same staff lives in Telegram: meals planned from what is in the kitchen, schedule reminders,
an evening check-in that logs the session. Only text passes through Telegram; `/forget` deletes everything stored
about a player.

<p>
  <img src="docs/media/gif/telegram.gif" alt="Telegram: Coach Mei plans meals and the bot checks in" width="49%">
  <img src="docs/media/gif/telegram_booking.gif" alt="Telegram: the court offer, invitations and Book it" width="49%">
</p>

### 9 · Booking agent: a court that is fair to everyone

"Doubles with Amy and Ben on Saturday evening." The local model reads the request; the fitness coach agent sets the
length (a sore knee means 1 hour); the agent checks each player's calendar and rough area, searches 18 sports
centres and ranks free courts by the longest trip anyone would make. Then it books on the venue's website in its own
browser: code types the password (the model never sees it), and it stops before the final confirm until the player
taps "Book it".

![Find a court: the fairest centre, longest trip about 29 minutes, of 18 centres checked](docs/media/gif/court_map.gif)
![The agent books in its own browser and stops for the player's yes](docs/media/gif/browser.gif)

### 10 · Agent trace

Every run records its LLM calls, tool calls, checks, messages and the moments it waits for a person, step by step,
on the station. You see your own runs in full; other people's runs show their steps and timings but not their text
(see [Security and operations](#security-and-operations)).

![Agent trace: each LLM call, tool call and human approval](docs/media/gif/agent_trace.gif)

## How it works

![Architecture: match video to 3D shots and match data, coach agents with memory, simulator, coaching](docs/media/architecture.gif)

1. **Perception.** TrackNetV5 finds the shuttle in 2D; monocular 3D reconstruction gives its flight; hits and poses
   are detected. The result is structured match data: every shot, its speed, height and landing spot.
2. **Facts, not guesses.** Deterministic code computes every number. The local LLM (Qwen3-8B INT4 on the live demo;
   Qwen3-4B INT4 in the Stage I prototype) only explains them, and a verifier rejects any reply whose figures do not
   match the data or the cited study.
3. **Coach agents with memory.** Each coach reads the facts in its own area plus the player's memory (injuries,
   schedule, feedback), and tests advice in a simulator before giving it.
4. **On one card.** The LLM runs on OpenVINO GenAI or vLLM on the Arc Pro B70 (Ollama on other GPUs), or vLLM on one
   NVIDIA L4; the web app talks to an agent gateway on the same station. Nothing goes to an outside model.
5. **The agent operates the app.** A message is routed by rules in code first, then by the local model; the reply's
   actions run in the browser, and multi-step requests become jobs that wait for the player before anything is
   booked or confirmed ([docs/agent_api.md](docs/agent_api.md)).

### One NVIDIA L4 (the live demo)

`server/l4.sh` runs the whole station on one L4 (24 GB), e.g. a Google Cloud g2-standard-8 VM (`server/gcp_l4.sh`):

| On the GPU (vLLM) | On the CPU |
|---|---|
| Qwen3-8B, AWQ INT4 with an FP8 KV cache: the coaches, the router's fallback, the round table | Llama Guard 3 1B (Ollama): the safety checks |
| Qwen3-Embedding and Qwen3-Reranker: retrieval | Omnilingual ASR CTC 1B: voice input |
| Qwen3-1.7B with distilled adapters: the technique, fitness and daily-life roles | The agent gateway (Node), the web app, Caddy with HTTPS |
| The perception worker (TrackNetV5, RTMPose; container): uploads and the live camera | |

All 28 test suites of the gateway pass on it (`agent/test/`, 2026-12-09).

![Booking agent: request, calendars, travel map, court, confirmation](docs/media/booking_agent.gif)

## Security and operations

How the live demo is run and what it keeps (checked on the VM on 2026-12-09):

- **Admin gate.** The routes that change the coaches or reach every player (approving, declining, retiring or rolling
  back a playbook change, the research and evolution runs, pushing a plan to players, reminders) answer 403 unless the
  caller is the station itself or a signed-in account listed in `ADMIN_USERS`. The Lab is read-only for everyone else,
  the demo guest included, and `/api/players` returns only the caller's own players. The gateway listens on
  127.0.0.1 only, behind Caddy ([agent/src/server.js](agent/src/server.js)).
- **What the agent trace keeps, and who sees it.** For each run (a chat request, a Telegram message, a round table,
  a nightly job): its steps, the request's text and each step's output, cut to 160 characters, tagged with a hash
  of who asked. You see your own runs in full; anyone else sees other people's runs with every piece of text removed
  (only step types, timings and counts), and at most 100 runs. Only an admin sees all text. The file rotates daily and
  runs older than 14 days are deleted ([agent/src/trace.js](agent/src/trace.js)).
- **Delete my data deletes everything that is yours.** The account and its sessions, the profile, memories, plan and
  entered results, the chat thread with its cards, the 約球 games you hosted, the videos you uploaded with their
  analysis and clips, your rated feedback and your trace runs, including each store's previous-version copy.
  Copies in the backups below age out within 7 days. Uploaded videos are visible only to their uploader and deleted
  after 30 days either way.
- **Atomic writes.** Every JSON store is written to a temporary file, flushed to disk and renamed over the old one,
  which is kept as `<file>.bak`; a store that does not parse is loaded from that copy instead of starting empty
  ([agent/src/atomic.js](agent/src/atomic.js)).
- **Backups.** A daily snapshot of the VM's disk, kept 7 days, with deletion protection on the VM, and a nightly tar
  of `agent/data` on the VM, kept 7 days ([server/ops/backup.sh](server/ops/backup.sh)).
- **Restart at boot, and a watchdog.** A systemd unit runs `server/l4.sh start` at boot
  ([server/systemd/](server/systemd); not yet tested with a real reboot). Every 5 minutes a watchdog probes the
  gateway and the web server and restarts them after two failed rounds in a row; restarts and a disk over 85% full
  are written to an alerts log on the VM ([server/ops/watchdog.sh](server/ops/watchdog.sh)). Logs are appended and
  rotated daily, 7 kept.

## Measured on the live demo

Measured on the live demo (one NVIDIA L4: Qwen3-8B AWQ INT4 on vLLM, Llama Guard 3 1B on the CPU) on 2026-12-09, as a
demo guest, from the VM:

| | |
|---|---|
| A request the rules in code settle (open a page, a match or a rally, the rating) | 28–46 ms (5 requests) |
| A coach's answer from the local model, with the safety check | an acknowledgement at 1.5 s, the full answer at 2.8–3.6 s (2 questions) |
| Web chat runs that used the model and the guard, the week before (agent trace) | p50 2.5 s, p90 4.3 s (74 runs) |
| A round table with the guard, the week before (agent trace) | p50 15.8 s (47 runs) |

## Measured on the Stage I prototype

Measured on our test GPU (Qwen3-4B, 4-bit), from the agent trace:

| | |
|---|---|
| Coach reply, verified | 0.8 s |
| Round table, 9–10 turns | 4.0 s |
| Booking offer (calendars, 18 centres, travel times) | 3.3 s |
| Browser booking, 28 steps | 9.4 s |
| End-to-end tests | 23/23 booking · 21/21 gateway and Telegram |

## Measured on the Arc Pro B70

Measured on the organizer's B70 instance, with Qwen3-8B bf16 under vLLM 0.26 for XPU (`server/b70.sh`):

| | |
|---|---|
| Single user | 34.6 tok/s, first token 0.14 s ([performance_b70.md](docs/performance_b70.md)) |
| Live Telegram coaching inside a 10 s reply target (p95) | 3 questions/s at the edge, planned at 2/s: about 12,000 daily active players ([capacity_b70.md](docs/capacity_b70.md)) |
| Pre-session advice for 5,000 players due at once | 9.8 min with pacing and priority, against 2 h 20 min one at a time, with live chat still under 10 s ([scheduling_5000_users.md](docs/scheduling_5000_users.md)) |
| Failed requests | 0 of 16,410 live questions and 25,015 background messages |

`server/b70.sh` now serves Qwen3-8B as INT4 (AWQ) weights with an FP8 KV cache, the fastest of 14 serving options measured: 2× single-user speed, 1.67× throughput at 32 users, Telegram inside 10 s at 4 questions/s, and GSM8K 93.5% against 94.0% for bf16 ([inference_opt_b70.md](docs/inference_opt_b70.md)). The figures above are bf16; capacity has not yet been remeasured with the new setting.

## Repository

| Folder | What it is |
|---|---|
| [`web/`](web) | The interface: React + Three.js (Vite). Dashboard, agent dock and chat, match analysis, coaches, round table, 約球, live camera and live replay, voice, highlights, Lab; the front page in `web/public/welcome*.html` |
| [`agent/`](agent) | Agent gateway (Node): the agent that operates the app (router, actions, jobs), grounded coach chat on a local LLM with a number verifier, player memory, retrieval (RAG), self-evolving playbooks, 約球 and skill ratings, the booking agent, accounts, safety checks, voice, and the coach on Telegram and Messenger. Tests in `agent/test/` |
| [`llm-server/`](llm-server) | Qwen3-4B INT4 on OpenVINO GenAI behind an OpenAI-compatible API, for the Arc Pro B70 |
| [`server/`](server) | `l4.sh`: the whole station on one NVIDIA L4 (`gcp_l4.sh` makes the VM); `b70.sh`: on the Arc Pro B70; `start.sh`: Ollama or OpenVINO and the gateway; `perception.sh`, `highlights.sh`, `guard.sh`, `voice.sh`: the workers; benches and load simulations |
| [`deck/`](deck) | Proposal deck (PDF, PPTX), the scripts that build it and record the app, and [`deck/promo`](deck/promo): the demo film in Remotion, built with [video-shotcraft](https://github.com/Vincentwei1021/video-shotcraft) shot recipes |
| [`docs/`](docs) | Demo video and README media, demo video script, coach portrait prompts |

## Run it

On one NVIDIA L4 (Ubuntu), the whole station behind HTTPS, as in the live demo:

```bash
cp agent/.env.example agent/.env          # optional: TELEGRAM_BOT_TOKEN (Messenger and Meta sign-in: see agent/src/channels/messenger.js, agent/src/oauth.js)
server/l4.sh setup                        # one time: Node.js, Chrome, npm installs, the web build
server/l4.sh start                        # models, guards, gateway, web app, Caddy
```

Or on a coaching station (Linux, NVIDIA or Intel GPU) with the web app run separately:

```bash
cp agent/.env.example agent/.env          # set TELEGRAM_BOT_TOKEN to use the Telegram coach
BACKEND=ollama ./server/start.sh          # or BACKEND=openvino on the Arc Pro B70
```

On any machine with a browser:

```bash
cd web && npm install
echo VITE_AGENT_URL=http://<station-ip>:8787 > .env.local
npm run dev
```

Tests: `cd agent && node test/<suite>.mjs` for any of the suites in `agent/test/` (the agent's routing and actions,
約球, ratings, accounts, guards, voice, retrieval, the booking agent in a real headless Chrome, the gateway and the
Telegram bot end to end against a fake Telegram API and the real local model), and `cd web && npm test` for the web
app's unit tests (`node --test`: the match result, the match analytics, the player pages' numbers and terms).
GitHub Actions ([.github/workflows/ci.yml](.github/workflows/ci.yml)) runs on every push and pull request: `npm ci`
in both folders, the web build, the web unit tests, and the gateway suites that need no GPU, no model and no Chrome.

## The coaching staff

- **Grounded replies.** Deterministic code computes every match number; the model only explains them. A verifier
  checks each figure against the fact or study cited in the same sentence and rejects the reply otherwise.
- **Round table.** Held live by the coach agents on the local model: each argues for one priority from its own facts,
  the fitness coach checks every request against the player's memory and challenges one that clashes, the challenged
  coach answers, and the head coach rules by fixed priorities (health limits first, then points at stake). Every turn
  goes through the verifier; four measurable goals and a 7-day plan come out. Without the gateway a templated meeting
  is shown and labelled as such.
- **Self-evolving.** A research agent searches OpenAlex, arXiv and Semantic Scholar every night and keeps findings
  whose numbers appear in the abstract. Each coach then reflects on player feedback, rejected drafts and new findings,
  and proposes changes to its own playbook. A change is adopted only if it cites a study in the coach's area, passes
  the safety check and does not regress on the coach's test questions; anything about health waits for a human coach.
  Every version can be rolled back (web: Lab).
- **24-hour coach on Telegram.** Food at home and meals timed to training, the player's schedule with a reminder an
  hour before each session, the training log with an evening check-in. Only text passes through Telegram;
  `/forget` deletes everything stored about a player.
- **Booking agent.** "Doubles with Amy and Ben on Saturday evening": the local model reads the request and the fitness coach agent
  sets the length (a sore knee means 1 hour); the agent checks every player's calendar and rough area (shared on
  Telegram, rounded to about 1 km), searches 18 sports centres and ranks the free courts by the longest trip anyone
  would make, in estimated minutes by MRT and bus. Then it books on the venue's website itself, in a
  headless browser on the station: the local model reads each page and picks the next control, code types the member
  password (the model never sees it) and stops before the final confirm until the player taps "Book it"; then the agent
  confirms and reads back the booking reference (web: Find a court, Agent trace, with a screenshot per step). Venue
  names and locations are from OpenStreetMap; the booking site is a demo site on the station with sample schedules.
- **Agent trace.** Every run records its LLM calls, tool calls, checks, messages and the moments it waits for a person,
  on the station (web: Agent trace; `GET /api/trace`). Each person sees their own runs in full and everyone else's
  without text; runs are kept 14 days.

## Prototype status

- The sample match uses the lab's models and human shot labels. A newly uploaded video is analysed on the station by
  the perception worker (not in this repository): TrackNetV5 2D
  tracking, RTMPose players, court-line calibration, rule-based hits and a drag-ballistic 3D estimate. Its shot types,
  landing spots, points and 3D flights are estimates, measured against the human labels.
- The live replay plays recorded rallies as if live; the live camera analyses a real camera, with the same estimates.
- The booking site is a demo site on the station with sample schedules; no real court is booked.
- The 約球 club is 20 simulated players whose answers are code; nobody real is messaged. Messenger is off unless a
  Page is set up.
- The demo account lives in the visitor's browser and its own sandbox on the station; "Leave demo" clears it.
- The Telegram scene in the video shows the end-to-end test's real output; a bot token is needed to run it on a phone.
- The narration in the video is a synthetic voice (Kokoro TTS).

## Not in this repository

- The monocular 3D reconstruction and intent detection methods (closed blocks). The app ships their precomputed outputs for the sample match in `web/public/data/`.
- The broadcast footage of the sample match (not ours to redistribute) and model weights (downloaded; see
  `llm-server/README.md` and `web/README.md`).
- Runtime data on the station: players, conversations, feedback, playbooks and the knowledge base.
- The perception and highlights workers and their notes; `server/perception.sh` and `server/highlights.sh` show how
  the station runs them, and the app ships the sample match's outputs.
- The distillation data and adapter weights (`server/distill/`), the deck files and the design checks' screenshots
  (they contain frames of the broadcast footage).

## Credits

TrackNetV3 (MIT) and TrackNetV5 ([github.com/gino6178/TrackNetV5](https://github.com/gino6178/TrackNetV5)) for 2D
shuttle tracking; ShuttleSet (KDD 2023) labels; BodyParts3D 4.0, © The Database Center for Life Science, CC BY 4.0,
adapted via Human Atlas (MIT); Whisper tiny.en (MIT) via Transformers.js (Apache-2.0); MediaPipe Pose Landmarker
(Apache-2.0); Qwen3, Qwen3-Embedding and Qwen3-Reranker (Apache-2.0); Omnilingual ASR (Meta, Apache-2.0); Llama Guard 3
and Llama 3.2, Llama 3.2 Community License (Built with Llama; [docs/llama/](docs/llama)); YOLOX and RTMPose via rtmlib
(Apache-2.0); MapAnything (`facebook/map-anything-apache`, Apache-2.0), SAM 2.1 (Apache-2.0), RT-DETRv2 (Apache-2.0)
and Sapiens2 (Sapiens2 License) in the highlights worker; taste-skill (MIT) for the front page; map tiles ©
OpenStreetMap contributors; Serve (MIT, the same author). Coach portraits are AI-generated, fictional people.
