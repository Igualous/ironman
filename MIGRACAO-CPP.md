# Plano de Migração — Iron Man (Web/Three.js → Nativo C++)

> Documento vivo. Base de código de referência: **66.571 linhas de JS em 233 arquivos** (`src/`).
> Alvo recomendado: **Godot 4 + C++ (GDExtension)**. Alternativa "gráfico máximo": **Unreal 5 (C++)**.
> Não recomendado: engine própria em C++/Vulkan do zero.

## 1. Por que nativo (e o que NÃO melhora)

Ganhos reais: CPU/threading (tráfego, multidão, física, procedural), fim do overhead de draw/estado de
pipeline, shaders compilados offline (sem stutter), memória/carregamento, input nativo.
Ganho de GPU **depende do hardware e da técnica** — no mesmo iGPU ~1,5–2,5×; em GPU dedicada há muito
headroom (técnicas modernas: compute culling, GI, TAA/FSR, SSR, sombras CSM/VSM).

Baseline atual (preset HIGH, headless): ~264 draw calls/frame, ~3,2M tris/frame, 189 programas,
shadow pass ~1,0M tris, ~15–20 fps em iGPU de referência.

## 2. Inventário de módulos (escopo a portar)

| Módulo | Linhas | Arquivos | Complexidade | Observação |
|---|---:|---:|---|---|
| `story` | 23.188 | 72 | Alta | Maior esforço; muito é dado/lógica de missão |
| `city` | 9.629 | 28 | Alta | Procedural + `geobuf` + streaming + colisão |
| `world` | 6.944 | 54 | Média | Eventos/atividades; depende de city |
| `armor` | 4.225 | 8 | **Muito alta** | Geometria procedural + skin + anim (maior risco) |
| `hulk` | 3.505 | 11 | Alta | Personagem jogável + sets |
| `invasion` | 3.277 | 8 | Média | Invasão Chitauri (entidades + ondas) |
| `life` | 2.101 | 4 | Média | Tráfego/peds/veículos/havoc |
| `suitup` | 1.761 | 4 | Média | Gantry de vestir armadura |
| `i18n` | 1.677 | 16 | Baixa | **Reaproveitar quase 1:1** (JSON) |
| `combat` | 1.665 | 3 | Média | Estado de combate |
| `tower` | 1.180 | 4 | Baixa/Média | Interior da torre |
| `env` | 653 | 3 | Baixa | Céu/clima/iluminação |
| raiz (`main/player/input/hud/audio/...`) | 6.661 | 17 | Alta | Loop, composer, armas, partículas, settings |
| `fx` | 105 | 1 | Baixa | Efeitos |
| **Total** | **66.571** | **233** | | |

## 3. Arquitetura-alvo

- **Engine:** Godot 4 (GDExtension C++ para hot paths) / Unreal 5 (C++ + Blueprints para glue).
- **Física:** Jolt (Godot) / Chaos (Unreal). Passo fixo determinístico 60 Hz + interpolação.
- **Render:** Forward+/Clustered (Godot) ou Lumen/Nanite (Unreal); shaders offline/PSO cache.
- **Concorrência:** jobs em thread pool para cidade/IA; `WorkerThreadPool` (Godot).
- **Dados:** `i18n` e schema de save reaproveitados; missões como dados + scripts pequenos.
- **UI:** nativa (Control/C++) — HUD hoje usa DOM/canvas.

### Mapa de tradução (JS → alvo)

| Hoje (Three.js) | Godot 4 | Unreal 5 |
|---|---|---|
| `BufferGeometry` + `mergeGeometries` | `ArrayMesh` / `SurfaceTool` | `UStaticMesh` (procedural) |
| `InstancedMesh` | `MultiMesh` | `InstancedStaticMesh` |
| `ShaderMaterial` custom | `Shader`/`ShaderMaterial` (GDShader) | Material + HLSL/Custom |
| `SkinnedMesh` + `Bone` | `Skeleton3D` | `USkeletalMesh` |
| `Object3D` hierarquia | `Node3D` | `AActor`/`USceneComponent` |
| Raycast (custom/Three) | `PhysicsDirectSpaceState3D` (Jolt) | `LineTrace` (Chaos) |
| `requestAnimationFrame` | `_process`/`_physics_process` | `Tick` |
| `localStorage` save | `FileAccess`/`ResourceSaver` | `SaveGame` |
| WebAudio | `AudioStreamPlayer*` | `UAudioComponent` |

## 4. Fases, entregáveis e critérios de aceite

### Fase 0 — Decisão de arquitetura (≈0,5 pessoa-mês)
- [ ] ADR: engine, plataformas (Windows/Linux/Steam Deck), meta visual, paridade de conteúdo.
- [ ] Protótipo de benchmark (1 cena) medindo FPS/carga/CPU vs build web.
- [ ] Congelar meta visual e escopo (Free Roam + campanha completa?).
- **Aceite:** decisão registrada + alvo numérico de performance.

### Fase 1 — Fundação (≈0,5–1 pessoa-mês)
- [ ] Projeto, build/CI, empacotamento, crash reporting, profiling (Tracy/Superluminal).
- [ ] Loop de jogo (fixed timestep + interpolação), pausa, time scale.
- [ ] Input (teclado/mouse/gamepad), remapeamento.
- [ ] Settings + quality presets (portar `quality.js`), save/load (schema atual).
- [ ] Áudio nativo + mixagem (portar `audio.js`).
- [ ] i18n (reaproveitar `src/i18n/*`).
- **Aceite:** cena de teste a 60 fps; salvar/carregar; áudio; idiomas.

### Fase 2 — Vertical slice: armadura (≈1–1,5 pessoa-mês) — GATE
- [ ] Portar `armor/geom.js` (plates/lathe/profileSurface/tessellation) para meshes nativas.
- [ ] Portar `armor/build.js` (montagem + merge por material + skin rígido) e `helmet.js`.
- [ ] Rig/esqueleto + animação: gait, voo, combate (`armor/gait|flight|combat`).
- [ ] Câmera, HUD, armas, partículas, dano, troca de armaduras (`suits.js`).
- [ ] Medir draw calls/tris/frame vs baseline.
- **Aceite:** 1 armadura jogável (voo + combate) a 1080p60 em alvo médio; se falhar, ir para caminho híbrido.

### Fase 3 — Cidade (≈1,5–2,5 pessoa-mês)
- [ ] `city/layout|roads|buildings|facade|geobuf` (chunks merged) → ArrayMesh.
- [ ] `terrain|parks|props|signs|vegetation` + instancing (MultiMesh).
- [ ] `stream` (LOD/chunks por distância) + culling GPU-driven (compute).
- [ ] Colisão custom → Jolt; `lightmap`/iluminação.
- [ ] `landmarks`, interior/exterior, pontos de interesse.
- **Aceite:** cidade navegável com streaming + colisão a 60 fps.

### Fase 4 — Vida, combate e sistemas (≈1–1,5 pessoa-mês)
- [ ] `life`: tráfego, peds, veículos, havoc (IA em threads).
- [ ] `enemies.js`, `weapons.js`, `particles.js`, `missions.js`, `combat`.
- [ ] `hulk` (personagem + sets) e `invasion` (ondas Chitauri).
- **Aceite:** 2–5× mais agentes simultâneos que no browser mantendo 60 fps.

### Fase 5 — Story, torre e atividades (≈1,5–2,5 pessoa-mês)
- [ ] Engine de missão (`story/mission.js|sched.js|stage.js|cinema.js|dialogue.js`).
- [ ] Capítulos 1–3 (`story/ch2`, `story/ch3`, `story/missions/*`) — porta de dados/lógica.
- [ ] Atores e IA (`story/actors`, `story/ai`, `story/ctl`).
- [ ] `tower` (interior), `suitup` (gantry), `world/events|activities`.
- [ ] Save/checkpoint da campanha.
- **Aceite:** campanha completa com paridade de progressão.

### Fase 6 — Render e otimização (≈1–1,5 pessoa-mês, paralelo)
- [ ] Sombras CSM/VSM, GI, TAA + upscaler (FSR2/DLSS), SSR, volumétricos, bloom/DOF, HDR.
- [ ] LOD/streaming de texturas, compressão (BC7/ASTC), PSO cache.
- [ ] Perfil no CI; metas de p95 de frame.
- **Aceite:** 1080p60 iGPU/médio, 1440p60+ dedicada; load < 10 s; sem stutter de compilação.

### Fase 7 — Polimento, port e QA (≈1–2 pessoa-mês)
- [ ] Conquistas (Steam), acessibilidade, localização final.
- [ ] QA funcional/regressão, performance final, bugfix.
- [ ] Release Windows/Linux (+Steam Deck).

## 5. Cronograma e esforço

| Fase | Pessoa-mês |
|---|---:|
| 0 Decisão + protótipo | 0,5 |
| 1 Fundação | 0,5–1 |
| 2 Vertical slice armadura | 1–1,5 |
| 3 Cidade | 1,5–2,5 |
| 4 Vida/combate | 1–1,5 |
| 5 Story/torre/atividades | 1,5–2,5 |
| 6 Render/otimização | 1–1,5 |
| 7 Polimento/QA | 1–2 |
| **Total** | **~8–13 pessoa-mês** |

1 dev: ~9–14 meses. 2 devs: ~5–8 meses. **Vertical slice em 6–8 semanas**.

## 6. Alternativa híbrida (fallback)

Se o objetivo for só performance no browser: manter JS/Three e portar hot paths (geração procedural,
crowd/tráfego, física, generator da armadura) para **Rust/C++ via WASM**. ~2–4 semanas por módulo,
ganho moderado, sem reescrever render/story. Acionar se a Fase 2 não justificar o custo nativo.

## 7. Riscos

| Risco | Impacto | Mitigação |
|---|---|---|
| Armadura procedural não atinge paridade visual/perf | Alto | Protótipo cedo (Fase 2); fallback híbrido |
| `story` (23k linhas) domina o esforço | Alto | Portar dados/lógica, não reescrever narrativa |
| Paridade de shaders custom (facade/crowd/armor) | Alto | Orçar tempo; shaders offline desde o início |
| Scope creep visual (querer AAA) | Médio | Congelar meta na Fase 0 |
| Perda de distribuição leve (browser) | Médio | Avaliar híbrido; manter build web como demo |
| Curva de engine / build lento (Unreal) | Médio | Spike de 1 semana; preferir Godot se time pequeno |

## 8. KPIs de sucesso

- 1080p60 estável (p95 frame < 16,6 ms) no alvo mínimo; 1440p60 em GPU dedicada.
- Draw calls < 150 e zero recompilação de shader em runtime.
- Load < 10 s; zero stutter de compilação/GC.
- 2–5× mais agentes simultâneos mantendo 60 fps.
- Paridade funcional: Free Roam + campanha + 10 armaduras + torre + atividades + i18n + save.
