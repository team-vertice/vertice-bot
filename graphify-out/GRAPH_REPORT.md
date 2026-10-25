# Graph Report - vertice-bot  (2026-10-25)

## Corpus Check
- cluster-only mode — file stats not available

## Summary
- 148 nodes · 217 edges · 10 communities (7 shown, 3 thin omitted)
- Extraction: 99% EXTRACTED · 1% INFERRED · 0% AMBIGUOUS · INFERRED: 2 edges (avg confidence: 0.85)
- Token cost: 0 input · 0 output

## Graph Freshness
- Built from commit: `3e2d186f`
- Run `git rev-parse HEAD` and compare to check if the graph is stale.
- Run `graphify update .` after code changes (no API cost).

## Community Hubs (Navigation)
- Community 0
- Community 1
- Community 2
- Community 3
- Community 4
- Community 5
- Community 6
- Community 7
- Community 9

## God Nodes (most connected - your core abstractions)
1. `Tocador` - 18 edges
2. `compilerOptions` - 17 edges
3. `YouTube` - 11 edges
4. `Faixa` - 8 edges
5. `procurarSalaComGente()` - 6 edges
6. `acharSala()` - 6 edges
7. `escolherSala()` - 6 edges
8. `scripts` - 6 edges
9. `comandoEm()` - 4 edges
10. `resolverDestino()` - 4 edges

## Surprising Connections (you probably didn't know these)
- `OpcoesDoTocador` --references--> `Faixa`  [EXTRACTED]
  src/tocador.ts → src/youtube.ts
- `procurarSalaComGente()` --calls--> `acharSala()`  [EXTRACTED]
  src/radio.ts → src/salas.ts
- `resolverDestino()` --calls--> `escolherSala()`  [EXTRACTED]
  src/radio.ts → src/salas.ts
- `Tocador` --references--> `Faixa`  [EXTRACTED]
  src/tocador.ts → src/youtube.ts
- `despachar()` --calls--> `comandoEm()`  [EXTRACTED]
  src/radio.ts → src/comandos.ts

## Import Cycles
- None detected.

## Communities (10 total, 3 thin omitted)

### Community 0 - "Community 0"
Cohesion: 0.10
Nodes (25): comandoEm(), ComandoLido, PedidoDePlay, semMencao(), separarPlay(), acoes, Acao, acoes (+17 more)

### Community 1 - "Community 1"
Cohesion: 0.12
Nodes (9): DadosDoQuadro, EstadoDoTocador, FonteComDados, FonteDeAudio, FonteDeFaixas, OpcoesDoTocador, SILENCIO, Tocador (+1 more)

### Community 2 - "Community 2"
Cohesion: 0.10
Nodes (19): author, dependencies, @openvertice/bot-sdk, @roamhq/wrtc, youtubei.js, description, devDependencies, @types/node (+11 more)

### Community 3 - "Community 3"
Cohesion: 0.10
Nodes (19): compilerOptions, declaration, declarationMap, exactOptionalPropertyTypes, lib, module, moduleResolution, noUncheckedIndexedAccess (+11 more)

### Community 4 - "Community 4"
Cohesion: 0.13
Nodes (5): youtubei.js, CLIENTE, extrair(), OpcoesDoYouTube, Resolvido

### Community 5 - "Community 5"
Cohesion: 0.36
Nodes (8): acharSala(), Escolha, escolherSala(), listarSalas(), PedidoDeSala, SalaDeVoz, semAcento(), salas

### Community 7 - "Community 7"
Cohesion: 0.33
Nodes (6): scripts, build, radio, start, test, typecheck

## Knowledge Gaps
- **3 isolated node(s):** `@roamhq/wrtc`, `@types/node`, `typescript`
  These have ≤1 connection - possible missing edges. (Counts symbols only; 82 node(s) total have ≤1 connection when file, concept and rationale nodes are included.)
- **3 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `@openvertice/bot-sdk` connect `Community 2` to `Community 0`?**
  _High betweenness centrality (0.158) - this node is a cross-community bridge._
- **What connects `@roamhq/wrtc`, `@types/node`, `typescript` to the rest of the system?**
  _3 weakly-connected nodes found - possible documentation gaps or missing edges._
- **Should `Community 0` be split into smaller, more focused modules?**
  _Cohesion score 0.0967741935483871 - nodes in this community are weakly interconnected._
- **Why does `Tocador` connect `Community 1` to `Community 0`, `Community 4`?**
  _High betweenness centrality (0.156) - this node is a cross-community bridge._
- **Should `Community 1` be split into smaller, more focused modules?**
  _Cohesion score 0.1164021164021164 - nodes in this community are weakly interconnected._
- **Why does `YouTube` connect `Community 6` to `Community 0`, `Community 4`?**
  _High betweenness centrality (0.096) - this node is a cross-community bridge._
- **Should `Community 2` be split into smaller, more focused modules?**
  _Cohesion score 0.1 - nodes in this community are weakly interconnected._