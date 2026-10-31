# Graph Report - vertice-bot  (2026-10-31)

## Corpus Check
- 21 files · ~14,807 words
- Verdict: corpus is large enough that graph structure adds value.

## Summary
- 206 nodes · 343 edges · 10 communities (9 shown, 1 thin omitted)
- Extraction: 98% EXTRACTED · 2% INFERRED · 0% AMBIGUOUS · INFERRED: 8 edges (avg confidence: 0.81)
- Token cost: 0 input · 0 output

## Community Hubs (Navigation)
- Player Audio Engine
- Radio Command Dispatch
- Docs and Deployment
- Package Manifest
- TypeScript Config
- i18n and YouTube Types
- Voice Room Selection
- YouTube Streaming Client
- Command Parsing
- Build Script

## God Nodes (most connected - your core abstractions)
1. `Player` - 22 edges
2. `compilerOptions` - 17 edges
3. `t()` - 16 edges
4. `YouTube` - 11 edges
5. `Rádio do Vértice (README)` - 9 edges
6. `chooseRoom()` - 8 edges
7. `Track` - 8 edges
8. `findRoomWithPeople()` - 7 edges
9. `resolve()` - 7 edges
10. `candidateRooms()` - 7 edges

## Surprising Connections (you probably didn't know these)
- `dispatch()` --calls--> `commandIn()`  [EXTRACTED]
  src/radio.ts → src/commands.ts
- `durationOf()` --calls--> `t()`  [EXTRACTED]
  src/radio.ts → src/i18n.ts
- `enterDestination()` --calls--> `t()`  [EXTRACTED]
  src/radio.ts → src/i18n.ts
- `player` --calls--> `t()`  [EXTRACTED]
  src/radio.ts → src/i18n.ts
- `refreshButtons()` --calls--> `t()`  [EXTRACTED]
  src/radio.ts → src/i18n.ts

## Import Cycles
- None detected.

## Hyperedges (group relationships)
- **End-to-End Audio Playback Flow** — readme_youtubei_js, readme_ranged_chunked_download, readme_ffmpeg, readme_player_ten_ms_clock, readme_werift_transport [EXTRACTED 1.00]
- **Voice Room Targeting and Join Fallback Flow** — readme_voice_room_selection, readme_autorvoz, readme_command_set, readme_command_prefix_and_mention [EXTRACTED 1.00]
- **Containerized Bot Deployment** — readme_docker_deployment, docker_compose_bot_service, docker_compose_host_docker_internal, readme_vendored_sdk_tarball, readme_env_file_reader [INFERRED 0.85]

## Communities (10 total, 1 thin omitted)

### Community 0 - "Player Audio Engine"
Cohesion: 0.08
Nodes (9): AudioSource, FrameData, Player, PlayerOptions, PlayerState, SILENCE, SourceWithData, TrackSource (+1 more)

### Community 1 - "Radio Command Dispatch"
Cohesion: 0.08
Nodes (30): Action, actions, alreadyHandled, bot, BUTTON_ACTIONS, Context, Destination, dispatch() (+22 more)

### Community 2 - "Docs and Deployment"
Cohesion: 0.12
Nodes (21): compose service 'bot', host.docker.internal via extra_hosts host-gateway, Non-Commercial Software License 1.0, minimumReleaseAgeExclude for @openvertice/bot-sdk, Audio Pipeline (link/term → youtubei.js → CDN bytes → ffmpeg → PCM 48 kHz mono → werift), autorVoz (caller's voice room snapshot), Bot Card Buttons (pause/next/shuffle/repeat/stop/leave), Channel Prefix and @bot Mention Dispatch (+13 more)

### Community 3 - "Package Manifest"
Cohesion: 0.08
Nodes (23): author, dependencies, @openvertice/bot-sdk, youtubei.js, description, devDependencies, @types/node, typescript (+15 more)

### Community 4 - "TypeScript Config"
Cohesion: 0.10
Nodes (19): compilerOptions, declaration, declarationMap, exactOptionalPropertyTypes, lib, module, moduleResolution, noUncheckedIndexedAccess (+11 more)

### Community 5 - "i18n and YouTube Types"
Cohesion: 0.15
Nodes (11): youtubei.js, Dict, dicts, Lang, register(), en, es, pt (+3 more)

### Community 6 - "Voice Room Selection"
Cohesion: 0.25
Nodes (15): candidateRooms(), Choice, chooseRoom(), findRoom(), hasWildcard(), listRooms(), looksLikeRoomCode(), resolve() (+7 more)

### Community 7 - "YouTube Streaming Client"
Cohesion: 0.31
Nodes (4): t(), durationOf(), refusalNotice(), YouTube

### Community 8 - "Command Parsing"
Cohesion: 0.23
Nodes (7): commandIn(), ParsedCommand, PlayRequest, splitPlay(), stripMention(), actions, extract()

## Knowledge Gaps
- **5 isolated node(s):** `@types/node`, `typescript`, `autorVoz (caller's voice room snapshot)`, `Channel Prefix and @bot Mention Dispatch`, `minimumReleaseAgeExclude for @openvertice/bot-sdk`
  These have ≤1 connection - possible missing edges or undocumented components. (Counts symbols only; 99 node(s) total have ≤1 connection when file, concept and rationale nodes are included.)
- **1 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `Player` connect `Player Audio Engine` to `Radio Command Dispatch`?**
  _High betweenness centrality (0.132) - this node is a cross-community bridge._
- **What connects `@types/node`, `typescript`, `autorVoz (caller's voice room snapshot)` to the rest of the system?**
  _5 weakly-connected nodes found - possible documentation gaps or missing edges._
- **Should `Player Audio Engine` be split into smaller, more focused modules?**
  _Cohesion score 0.07948717948717948 - nodes in this community are weakly interconnected._
- **Why does `@openvertice/bot-sdk` connect `Package Manifest` to `Radio Command Dispatch`?**
  _High betweenness centrality (0.107) - this node is a cross-community bridge._
- **Should `Radio Command Dispatch` be split into smaller, more focused modules?**
  _Cohesion score 0.08253968253968254 - nodes in this community are weakly interconnected._
- **Why does `YouTube` connect `YouTube Streaming Client` to `Radio Command Dispatch`, `i18n and YouTube Types`?**
  _High betweenness centrality (0.044) - this node is a cross-community bridge._
- **Should `Docs and Deployment` be split into smaller, more focused modules?**
  _Cohesion score 0.12318840579710146 - nodes in this community are weakly interconnected._