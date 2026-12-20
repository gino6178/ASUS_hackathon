# ShuttleCoach

**One camera in. A self-evolving coaching staff out. Self-hosted, with no third-party AI.**

ShuttleCoach is a private, self-hosted team of AI badminton coaches, and an agent that runs the whole app for the
player.

- **Match analysis.** A match video becomes 3D shuttle flight, shot speeds and heat zones.
- **Coaches.** Four coach agents read the match together with each player's memory. They debate the week at a round
  table and agree a training plan. Every night each coach evolves its own playbook from new research and the player's
  feedback, behind safety gates.
- **Games and courts.** The agent finds players for a game (約球) and books a court that is fair to everyone.
- **The agent bar.** Say what you want in the bar at the bottom of any page and the agent does it:
  - "open the match against CHOU", "game 2 point 5 in 3D", "我輸在哪？";
  - "doubles Saturday evening, need 3", "find a court for Friday evening".

  It stops before anything that books, sends or deletes until you tap.

Every model runs on one GPU server of our own. The station is built for one Intel Arc Pro B70 (32 GB), where it serves
about 1,250 people at once (see [Performance on the Arc Pro B70](#performance-on-the-arc-pro-b70)). During the
competition the live demo ran the same stack on one NVIDIA L4 cloud VM. No third-party AI API is called, and match
video and player data stay on that server.

ASUS UGen AI League 2026 · Battlefield Thunderstorm (ASUS UGen Intel Arc Pro B70 32GB) · Theme: Everyday AI · Team rm-rf-2

**Live demo: offline.** The demo site ran on one NVIDIA L4 VM during the competition and was taken down when the
competition ended in December 2026, with every account and upload on it. The VM can be rebuilt from this repository
with `server/l4.sh` (see [Run it](#run-it)). The [demo video](#demo-video) and the screenshots below show the app.

## Contents

- [Demo video](#demo-video)
- [Features](#features)
- [How it works](#how-it-works)
- [Performance on the Arc Pro B70](#performance-on-the-arc-pro-b70)
- [Measured on the live demo (NVIDIA L4)](#measured-on-the-live-demo-nvidia-l4)
- [Security and operations](#security-and-operations)
- [Run it](#run-it)
- [Repository](#repository)
- [Prototype status](#prototype-status)
- [Not in this repository](#not-in-this-repository)
- [Credits](#credits)

## Demo video

[![ShuttleCoach: one camera in, a full coaching staff out. Click to watch the demo on YouTube](docs/media/cover.jpg)](https://youtu.be/IoburYg953w)

| | |
|---|---|
| ▶ **Demo video** (2:59, narrated) | [Watch on YouTube](https://youtu.be/IoburYg953w) · [download MP4 (32 MB)](https://github.com/gino6178/ASUS_hackathon/raw/main/docs/media/ShuttleCoach_demo.mp4) |
| 🖱 **Full walkthrough** (8:43, no narration) | [download MP4 (21 MB)](https://github.com/gino6178/ASUS_hackathon/raw/main/docs/media/ShuttleCoach_walkthrough.mp4): every page operated in order, from opening the app to the agent trace |

The videos were recorded before the agent bar, the dashboard and 約球 were added; the features below show those. The
narration's "100% offline" describes a single B70 workstation. The live demo was the same self-hosted stack on one
cloud GPU server, with no third-party AI APIs.

## Features

### 1 · The agent runs the app

A bar at the bottom of every page, and the full chat at `#/chat`, take typed or spoken requests in Traditional Chinese
or English.

- **Rules first, then the model.** Rules in code route a message first
  ([agent/src/agent/router.js](agent/src/agent/router.js)); only what they cannot settle goes to the local model.
- **Actions.** A reply can carry actions that the app carries out:
  - open a page, a match, a rally in 3D or a coach;
  - filter a list, start the tour, switch the sample player;
  - remember a note, export the shots, turn the live camera on or off.
- **It knows where you are.** The request carries what is on screen, so "this rally" and "next rally" mean what the
  player is looking at.
- **Jobs.** Longer requests become jobs whose steps show as they run: 約球, a court search, this week's plan, a score, a
  coach's answer. A job that books or confirms waits for the player's tap.

Every user action in the app has an agent path: 74 of 74 ([docs/agent_api.md](docs/agent_api.md)). Three suggestion
chips above the bar change with the page.

### 2 · Dashboard

The home page opens with one finding from the player's latest match, computed in the browser with a one-tap action,
for example 「後場反手區丟了 8/50 分 → 看第一分回放」. Below it are:

- the rating, the last match's numbers, the next game and this week's plan;
- a weekly progress card: rating trend, errors per game, plan adherence and the goal;
- a one-tap 「記錄一次練球」 and a share image of the latest result.

### 3 · Match analysis and 3D replay

Drop in match footage; the station calibrates the court, tracks the shuttle in 2D and lifts every trajectory into 3D.
Each rally becomes a 3D replay with shot type, speed, height and landing spot, beside the original video. The upload
page shows where to put the phone, with a still from the chosen file and the court lines drawn on it.

![Rally 3D view: the match video beside the 3D replay of the same rally](docs/media/gif/rally_3d.gif)

### 4 · Four coach agents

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

### 5 · Ask any coach, and 「我輸在哪？」

Type or speak a question.

- **Checked figures.** A verifier checks every figure against the match data or the cited study before the reply is
  shown. Each citation chip names its source.
- **Speed.** The agent bar answers within 1.5 s and shows the coach's full answer inline when it arrives.
- **「我輸在哪？」** ("where did I lose it") answers in tens of milliseconds, straight from code: the three biggest causes
  of the points lost, by how the rally ended, the last stroke and the court zone. Each cause opens those rallies.

![Ask a coach: the local model's reply, every figure verified](docs/media/gif/ask_coach.gif)

### 6 · Round table

The coaches debate the week live on the local model.

- Each coach argues for one priority from its own facts.
- The fitness coach checks every request against the player's memory and challenges one that clashes.
- The head coach rules by fixed priorities (health first, then the points at stake) and writes four measurable goals
  and a 7-day plan.
- Every turn passes the number verifier and a check for short, off-language or trivial turns.

![Round table: the conflict card, the head coach ruling and the plan](docs/media/gif/round_table.gif)

### 7 · 約球 and skill ratings

"週六晚上雙打 缺3個" (doubles on Saturday evening, three players short):

1. The agent parses the request in code.
2. It ranks the members of a demo club by how likely each is to say yes. The club is 20 simulated players around
   Taipei, labelled as such in the app.
3. It asks them in rounds and picks the time most of them accept.
4. It waits for the player's OK.

After the game the player enters the score. Ratings are TrueSkill / OpenSkill style (μ, σ), singles and doubles, and
provisional until 5 games ([agent/src/skill.js](agent/src/skill.js), [agent/src/play/](agent/src/play)). Nobody real is
ever messaged.

### 8 · Booking agent: a court that is fair to everyone

"Doubles with Amy and Ben on Saturday evening."

1. The local model reads the request.
2. The fitness coach agent sets the length: a sore knee means 1 hour.
3. The agent checks each player's calendar and rough area.
4. It searches 18 sports centres and ranks the free courts by the longest trip anyone would make.
5. It books on the venue's website in its own browser. Code types the password, so the model never sees it.
6. It stops before the final confirm until the player taps "Book it".

![Find a court: the fairest centre, longest trip about 29 minutes, of 18 centres checked](docs/media/gif/court_map.gif)
![The agent books in its own browser and stops for the player's yes](docs/media/gif/browser.gif)

### 9 · Voice, live mode and highlights

- **Voice.** The mic button records a clip. Meta's Omnilingual ASR (CTC 1B) turns it into words on the station's CPU,
  and the clip is deleted once read ([agent/src/media/asr.js](agent/src/media/asr.js)).
- **Live camera.** A phone or webcam sends frames to the perception worker over a WebSocket.
  - The court is fitted first: a frame must pass the court gate several times in a row. MapAnything's floor horizon
    helps when the line fit is unsure.
  - Then rallies are tracked as they happen, and the coaches give short briefs between points.
- **Highlights.** The station makes slow-motion clips of a match's best smashes, each with a frozen-time orbit or a
  zoom. The browser's highlight reel renders the top rallies like a broadcast, as a 9:16 or 16:9 video ready to post.

![Auto highlight reel: the top five rallies, played with slow motion on the winning smash](docs/media/gif/auto_highlights.gif)

### 10 · Self-evolving coach agents

The coaches are not fixed prompts: each one is an agent that evolves its own playbook.

- **Every night.** A research agent searches OpenAlex, arXiv and Semantic Scholar and adds findings to the knowledge
  base. Each coach then reflects on the player's feedback and the drafts its verifier rejected, and proposes a new
  version of its playbook.
- **The gate.** A change is adopted only if it cites a study, passes the safety check and does not regress on the
  coach's test questions.
- **Health waits for a human.** Anything about health waits for a human coach (an admin account), who can decline it.
  Every version can be rolled back.

![Every night each coach agent evolves its own playbook: research, reflect, propose, gate, adopt v+1](docs/media/gif/evolution_loop.gif)

<p>
  <img src="docs/media/gif/research.gif" alt="Knowledge base: findings from the nightly research agent" width="49%">
  <img src="docs/media/gif/safety_gate.gif" alt="Safety gate: health changes need a human coach" width="49%">
</p>

### 11 · 24-hour coach on Telegram

Between sessions the same staff lives in Telegram:

- meals planned from what is in the kitchen;
- schedule reminders;
- an evening check-in that logs the session.

Only text passes through Telegram; `/forget` deletes everything stored about a player. Facebook Messenger can carry the
same staff once a Page is set up (off by default).

<p>
  <img src="docs/media/gif/telegram.gif" alt="Telegram: Coach Mei plans meals and the bot checks in" width="49%">
  <img src="docs/media/gif/telegram_booking.gif" alt="Telegram: the court offer, invitations and Book it" width="49%">
</p>

### 12 · Agent trace

Every run records its LLM calls, tool calls, checks, messages and the moments it waits for a person, step by step, on
the station. You see your own runs in full. Other people's runs show their steps and timings but not their text.

![Agent trace: each LLM call, tool call and human approval](docs/media/gif/agent_trace.gif)

## How it works

![Architecture: match video to 3D shots and match data, coach agents with memory, simulator, coaching](docs/media/architecture.gif)

1. **Perception.** TrackNetV5 finds the shuttle in 2D; monocular 3D reconstruction gives its flight; hits and poses
   are detected. The result is structured match data: every shot, its speed, height and landing spot.
2. **Facts, not guesses.** Deterministic code computes every number. The local LLM (Qwen3-8B, INT4) only explains
   them, and a verifier rejects any reply whose figures do not match the data or the cited study.
3. **Coach agents with memory.** Each coach reads the facts in its own area plus the player's memory (injuries,
   schedule, feedback), and tests advice in a simulator before giving it.
4. **Retrieval.** The coaches cite passages from:
   - the BWF Laws;
   - the Taiwan FDA food composition data;
   - the drill library, the playbooks and the research findings.

   Search uses BM25 and Qwen3-Embedding merged, then Qwen3-Reranker ([agent/src/rag.js](agent/src/rag.js)).
5. **Safety.** Llama Guard 3 1B checks what the player writes and the final reply or plan. Medical advice is handled by
   rules in code: medical red flags, and no doses or diagnoses ([agent/src/safety/](agent/src/safety)).
6. **The agent operates the app.** A message is routed by rules in code first, then by the local model. The reply's
   actions run in the browser, and multi-step requests become jobs that wait for the player before anything is booked
   or confirmed ([docs/agent_api.md](docs/agent_api.md)).

### On one card

| | Arc Pro B70, 32 GB (`server/b70.sh`) | NVIDIA L4, 24 GB: the live demo (`server/l4.sh`) |
|---|---|---|
| Language model | Qwen3-8B, AWQ INT4 with an FP8 KV cache, on vLLM 0.26 for XPU | Qwen3-8B, AWQ INT4 with an FP8 KV cache, on vLLM |
| Retrieval | Qwen3-Embedding-0.6B on the second card | Qwen3-Embedding and Qwen3-Reranker on the GPU |
| Small roles | | Qwen3-1.7B with distilled adapters: technique, fitness, daily life |
| On the CPU | The agent gateway (Node) and the web app | Llama Guard 3 1B, Omnilingual ASR, the gateway, the web app, Caddy with HTTPS |
| Perception | | The perception worker (TrackNetV5, RTMPose), in a container: uploads and the live camera |

## Performance on the Arc Pro B70

All of this was measured on the organizer's Stage II instance:

- 2 × Intel Arc Pro B70 32 GB;
- Xeon, 86 cores, 256 GB RAM;
- vLLM 0.26.0 for XPU.

The language model runs on GPU 0 and the embedding model on GPU 1. Raw results are in [`docs/bench/`](docs/bench), and
each study links the script that reproduces it.

**The headline: about 1,250 people using ShuttleCoach at the same moment on one B70, measured twice, with every
interactive reply p95 under 10 s and no failed request.** That is about 5,000 heavy daily active users, or about 16,700
registered players.

| Study | Result | Details |
|---|---|---|
| Single-user speed | 34.6 tok/s in bf16, **70.6 tok/s** with INT4 (AWQ) + FP8 KV cache; first token 0.14 s | [performance_b70.md](docs/performance_b70.md), [inference_opt_b70.md](docs/inference_opt_b70.md) |
| 14 serving options | AWQ INT4 + FP8 KV cache is the best: 2.0× single-user speed, 1.67× throughput at 32 users, 1.73× tokens per joule, GSM8K 93.5% against 94.0% | [inference_opt_b70.md](docs/inference_opt_b70.md) |
| Realistic user days, every feature | **1,250 people at once** passes twice (web chat p95 8.8 / 8.9 s); 1,400 passes once at the edge | [usersim_b70.md](docs/usersim_b70.md) |
| Synthetic Telegram load (bf16) | 2 questions/s planned, 3 at the edge (p95 9.3 s): about 12,000 daily active players | [capacity_b70.md](docs/capacity_b70.md) |
| 5,000 players due at once | Pre-session advice delivered in **9.8 min** with pacing and priority, against about 2 h 20 min one at a time, with live chat still under 10 s | [scheduling_5000_users.md](docs/scheduling_5000_users.md) |
| Reliability | 0 failed of 16,410 live questions and 25,015 background messages | [capacity_b70.md](docs/capacity_b70.md) |

### Model serving

`vllm bench serve`, 1,024 tokens in and 256 out (about one coaching turn), Qwen3-8B bf16:

| Concurrent users | Output tok/s (all users) | First token p50 / p90 | Time per output token | Failed |
|---:|---:|---:|---:|---:|
| 1 | 34.6 | 144 / 149 ms | 28.5 ms | 0 |
| 4 | 131.4 | 315 / 550 ms | 29.3 ms | 0 |
| 8 | 233.9 | 325 / 1,196 ms | 32.4 ms | 0 |

Through the app: one coach answer p50 3.3 s; 8 players asking at the same moment are all answered within 7.4 s. A
knowledge-base search takes 23 ms on GPU 1.

### Faster inference: 14 serving options

Each new token reads all 15.3 GiB of bf16 weights, so a single user is limited by memory bandwidth. Smaller weights
were the biggest gain:

| Option | Weights | 1 user tok/s | 32 users tok/s | Tokens per joule | GSM8K | Telegram p95 at 3 / 4 / 6 per s |
|---|---:|---:|---:|---:|---:|---|
| bf16 | 15.3 GiB | 34.6 | 583 | 2.71 | 94.0% | 9.3 / 11.4 / 27.3 s |
| FP8 weights + FP8 KV cache | 8.8 GiB | 56.6 | 883 | 4.22 | 91.5% | 6.2 / 7.0 / 15.1 s |
| INT4 (AWQ) | 5.7 GiB | 71.9 | 878 | 4.22 | 93.0% | 4.7 / 7.4 / 25.1 s |
| **INT4 (AWQ) + FP8 KV cache** (`server/b70.sh`) | 5.7 GiB | 70.6 | **971** | **4.69** | 93.5% | 5.1 / **6.4** / 20.6 s |
| Speculative decoding, EAGLE3 | 17.2 GiB | 49.6 (77.2 on real text) | 397 | 1.80 | 93.5% | 10.2 / 45.1 / 167 s |
| Intel llm-scaler-vllm 1.5, INT4 | 5.8 GiB | 69.9 | 834 | 3.99 | 93.0% | 6.0 / 65.7 / 172 s |

The full table also has FP8 alone, Intel AutoRound INT4, n-gram drafting, graph mode, prefix caching off and the
other llm-scaler builds. Findings:

- Prefix caching is essential: turning it off loses questions at 6 per second.
- Speculative decoding helps one user but collapses under load.
- Graph mode does nothing on XPU.
- All of this is in [inference_opt_b70.md](docs/inference_opt_b70.md).

### How many people at once

Five realistic user days were replayed: a coach, a varsity player, a rehab player, an amateur and a team manager. They
cover 226 steps across every feature: web chat, Telegram, round tables, research and reflection runs, and the booking
agent in its browser. The days were replayed for hundreds of simulated users at once, in 10-minute load windows.

**bf16 against AWQ INT4 + FP8 KV cache (p95):**

| Users at once | All interactive replies | Web chat | Telegram message | Round table |
|---:|---:|---:|---:|---:|
| 680 | 8.0 → **4.1 s** | 9.3 → 4.7 s | 8.7 → 4.8 s | 26.0 → 15.0 s |
| 900 | 8.9 → 4.1 s | 11.6 → 4.4 s | 9.1 → 4.7 s | 29.9 → 17.7 s |
| 1,150 | 10.9 → 6.1 s | 14.6 → 7.0 s | 10.9 → 7.3 s | 35.5 → 22.6 s |
| 1,400 | – → 7.0 s | – → 8.3 s | – → 8.1 s | – → 26.6 s |
| 1,700 | – → 9.3 s | – → 11.6 s | – → 10.8 s | – → 37.8 s |

AWQ doubled the number of people one card carries (680 → 1,400 at the planning point). The card stays at its 230 W
limit, so the gain is work per watt: about 6.1 users per W against 3.0.

**After the reply-latency and booking fixes (AWQ, final code):**

| | 1,250 | 1,250 again | 1,400 |
|---|---:|---:|---:|
| Web chat p95 | **8.8 s** | **8.9 s** | 9.9 s |
| Telegram message p95 | **8.1 s** | **7.1 s** | 8.0 s |
| All interactive replies under 10 s | 99.1% | 99.5% | 98.8% |
| Round table p50 / p95 | 16.2 / 22.8 s | 15.5 / 21.0 s | 17.3 / 22.4 s |
| Replies rewritten by the number check | 2.1% | 2.7% | 3.7% |
| Failed requests | 0 | 0 | 0 |
| LLM calls per second | 15.7 | 15.2 | 16.9 |

The fixes cut the work per reply:

- The number check stopped flagging warm-up times and clock times, so rewrites fell from 22% to about 2%.
- "Understand the message" writes 26 tokens instead of 70.
- The round table asks its first five turns at once, in its own priority lane.

Details, with every intermediate version, are in [usersim_b70.md](docs/usersim_b70.md).

### Capacity and scheduling

![Reply time as live load grows, p95 end to end, 5,000 players on file](docs/bench/full-20261118/capacity_reply_p95.svg)

Through the real gateway with 5,000 players on file (bf16):

- **Web chat** stays at p95 6.4–7.5 s from 1 to 8 questions per second.
- **Telegram** is the production path, with three model steps per message. It holds p95 ≤ 10 s up to 3 questions per
  second.
- **Planning.** Capacity is set at 2 per second, about 12,000 daily active players
  ([capacity_b70.md](docs/capacity_b70.md)).

When a club trains together, every member's pre-session advice falls due in the same minute. The gateway now:

- runs a pool of 16 with priority;
- puts live chat ahead of background work;
- batches store writes.

With that, 5,000 players are served in 9.8 minutes instead of about 141, and live chat never leaves its 10 s target
([scheduling_5000_users.md](docs/scheduling_5000_users.md)).

![Players who received their pre-session meal advice, 5,000 due at once](docs/bench/full-20261118/players_served.svg)

## Measured on the live demo (NVIDIA L4)

One NVIDIA L4, running Qwen3-8B AWQ INT4 on vLLM with Llama Guard 3 1B on the CPU. Measured on 2026-12-09 as a demo
guest, from the VM:

| | |
|---|---|
| A request the rules in code settle (open a page, a match or a rally; the rating; 「我輸在哪？」) | 28–62 ms |
| A coach's answer from the local model, with the safety check | acknowledgement at 1.5 s, full answer at 2.8–3.6 s |
| Web chat runs that used the model and the guard (agent trace, 74 runs) | p50 2.5 s, p90 4.3 s |
| A round table with the guard (agent trace, 47 runs) | p50 15.8 s |

## Security and operations

How the station is run and what it keeps:

- **Admin gate.** Some routes change the coaches or reach every player:
  - approving, declining, retiring or rolling back a playbook change;
  - the research and evolution runs;
  - pushing a plan to players, and reminders.

  They answer 403 unless the caller is the station itself or a signed-in account listed in `ADMIN_USERS`. The Lab is
  read-only for everyone else, the demo guest included. Every POST is checked for same origin and a JSON body. The
  gateway listens on 127.0.0.1 only, behind Caddy ([agent/src/server.js](agent/src/server.js)).
- **What the agent trace keeps, and who sees it.**
  - Each run keeps its steps, the request's text and each step's output (cut to 160 characters), tagged with a hash
    of who asked.
  - You see your own runs in full. Anyone else sees other people's runs with all text removed, at most 100 runs.
  - The file rotates daily, and runs older than 14 days are deleted ([agent/src/trace.js](agent/src/trace.js)).
- **Delete my data deletes everything that is yours:**
  - the account, its sessions, the profile, memories, plan and entered results;
  - the chat thread with its cards, the 約球 games you hosted and your court holds;
  - the videos you uploaded, with their analysis and clips;
  - your rated feedback and your trace runs;
  - each store's previous-version copy.

  Copies in the backups age out within 7 days. A test signs up, uses every store, deletes the account and searches
  every data file for what is left ([agent/test/delete_all.mjs](agent/test/delete_all.mjs)).
- **Uploads.** Up to 2 GB when signed in and 300 MB for a guest. An upload is refused when it would leave the disk
  under 15 GB free, and the file must actually be a video container. Only the uploader can open an upload, it is
  deleted after 30 days, and the queue survives a restart.
- **Load.** Only cookies the server signed count as their own client. Live model calls and guard checks have global
  limits, and past them the reply is a quick "busy, try again" instead of a long wait.
- **Atomic writes.** Every JSON store is written to a temporary file, flushed to disk and renamed over the old one,
  which is kept as `<file>.bak`. A store that does not parse is loaded from that copy instead of starting empty
  ([agent/src/atomic.js](agent/src/atomic.js)).
- **Backups, restarts and a watchdog.**
  - A daily snapshot of the VM's disk is kept 7 days, and the VM has deletion protection.
  - A nightly tar of `agent/data` is kept 7 days ([server/ops/backup.sh](server/ops/backup.sh)).
  - A systemd unit starts the station at boot ([server/systemd/](server/systemd)).
  - Every 5 minutes a watchdog probes the gateway and the web server, and restarts them after two failed rounds in a
    row ([server/ops/watchdog.sh](server/ops/watchdog.sh)).
  - Logs are appended and rotated daily.

## Run it

On one NVIDIA L4 (Ubuntu), the whole station behind HTTPS, as the live demo ran:

```bash
cp agent/.env.example agent/.env          # optional: TELEGRAM_BOT_TOKEN, ADMIN_USERS (Messenger and Meta sign-in: see agent/src/channels/messenger.js, agent/src/oauth.js)
server/l4.sh setup                        # one time: Node.js, Chrome, npm installs, the web build
server/l4.sh start                        # models, guards, gateway, web app, Caddy
bash server/ops/install.sh                # optional (uses sudo): start at boot, watchdog, nightly backup, log rotation
```

On the Arc Pro B70:

```bash
bash server/b70.sh start                  # vLLM (Qwen3-8B AWQ + FP8 KV cache) on GPU 0, embeddings on GPU 1, gateway, web app
bash server/bench_b70.sh                  # the serving and app benchmarks; see docs/ for the load studies
```

On any machine with a browser, against a running station:

```bash
cd web && npm install
echo VITE_AGENT_URL=http://<station-ip>:8787 > .env.local
npm run dev
```

**Tests.**

- **Gateway suites.** `cd agent && node test/<suite>.mjs` runs any of the 28 suites in `agent/test/`. They cover:
  - the agent's routing and actions, 約球, ratings, accounts and the admin gate;
  - deletion, uploads, admission control, atomic writes, guards, voice and retrieval;
  - the booking agent in a real headless Chrome;
  - the gateway and the Telegram bot end to end, against a fake Telegram API and the real local model.
- **Web unit tests.** `cd web && npm test` runs them (`node --test`).
- **CI.** GitHub Actions ([.github/workflows/ci.yml](.github/workflows/ci.yml)) runs on every push and pull request:
  the web build, the web tests, and the gateway suites that need no GPU, no model and no Chrome.

## Repository

| Folder | What it is |
|---|---|
| [`web/`](web) | The interface: React + Three.js (Vite). Dashboard, agent dock and chat, match analysis, coaches, round table, 約球, live camera and live replay, voice, highlights, Lab; the front page in `web/public/welcome*.html` |
| [`agent/`](agent) | The agent gateway (Node). Details below. Tests are in `agent/test/` |
| [`server/`](server) | Station scripts: `b70.sh` for the Arc Pro B70 and its benchmarks (`bench_b70.sh`, `full_bench_b70.sh`, `capacity_b70.sh`, `opt_bench_b70.sh`, `usersim.mjs`); `l4.sh` for one NVIDIA L4 (`gcp_l4.sh` makes the VM); `perception.sh`, `highlights.sh`, `guard.sh` and `voice.sh` for the workers; `ops/` and `systemd/` for operations |
| [`llm-server/`](llm-server) | An alternative backend: Qwen3-4B INT4 on OpenVINO GenAI behind an OpenAI-compatible API |
| [`docs/`](docs) | The B70 studies and their raw results (`docs/bench/`), the agent API and feature map, and the demo video and README media |
| [`deck/`](deck) | The scripts that build the deck and record the app, and [`deck/promo`](deck/promo): the demo film in Remotion, built with [video-shotcraft](https://github.com/Vincentwei1021/video-shotcraft) shot recipes |

The agent gateway in [`agent/`](agent) holds:

- the agent that operates the app: router, actions, jobs;
- grounded coach chat on a local LLM, with a number verifier;
- player memory, retrieval, and the self-evolving playbooks;
- 約球, skill ratings and the booking agent;
- accounts, safety checks and voice;
- the coach on Telegram and Messenger.

## Prototype status

- **The sample match** uses the lab's models and human shot labels.
- **Uploaded videos** are analysed on the station by the perception worker (not in this repository): TrackNetV5 2D
  tracking, RTMPose players, court-line calibration, rule-based hits and a drag-ballistic 3D estimate. Shot types,
  landing spots, points and 3D flights are estimates, measured against the human labels.
- **The live replay** plays recorded rallies as if live; the live camera analyses a real camera, with the same
  estimates.
- **The booking site** is a demo site on the station with sample schedules; no real court is booked.
- **約球** uses a club of 20 simulated players whose answers come from code; nobody real is messaged. Messenger is off
  unless a Page is set up.
- **The demo account** lives in the visitor's browser and its own sandbox on the station; "Leave demo" clears it.
- **Demo data and portraits** are labelled in the app. The coach portraits are AI-generated, fictional people.
- **The Telegram scene** in the video shows the end-to-end test's real output; a bot token is needed to run it on a
  phone. The video's narration is a synthetic voice (Kokoro TTS).

## Not in this repository

- The monocular 3D reconstruction and intent detection methods (closed blocks). The app ships their precomputed
  outputs for the sample match in `web/public/data/`.
- The broadcast footage of the sample match (not ours to redistribute) and the model weights (downloaded; see
  `llm-server/README.md` and `web/README.md`).
- Runtime data on the station: players, conversations, feedback, playbooks and the knowledge base.
- The perception and highlights workers and their notes. `server/perception.sh` and `server/highlights.sh` show how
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
OpenStreetMap contributors. The router, the Messenger channel, the guards, voice, the demo club, the highlights
pipeline and the CPU decision model come from [Serve](https://github.com/gino6178/serve-meta-hackathon) (MIT, the same
author); each file says what it took.
