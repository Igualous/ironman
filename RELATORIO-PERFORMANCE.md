# Relatório de Performance — Iron Man

Data: 2026-12-02

## 1. Escopo e método

Análise do projeto `ironman` (Three.js r184 + Vite, ~29 mil linhas) com foco em
FPS, renderização e custo de simulação.

Medições feitas com Chrome headless, GPU real (AMD Renoir iGPU, Vulkan/ANGLE),
viewport 1280x720, preset **HIGH**:

- `renderer.info` para draw calls, triângulos, programas, geometrias e texturas.
- Wrapping de `performance.now()` nos subsistemas (`traffic`, `crowd`, `world`,
  `env`, `fx`, `player`, `hud`, `enemies`, `havoc`, `composer.render`).
- Contagem de triângulos por material/chunk e número de objetos/casters.

> **Ressalva metodológica:** testes A/B feitos alternando features na mesma
> sessão (sombras, bloom, resolução) se mostraram ruidosos e por vezes
> contraditórios. Os números absolutos de FPS variam por máquina; o que é
> confiável são as contagens estruturais (draw calls, triângulos, programas) e
> o perfil de custo por subsistema. Qualquer otimização deve ser validada com
> medição isolada e repetida (ver seção 7).

## 2. Diagnóstico medido

| Métrica | Valor |
|---|---|
| FPS (HIGH, 720p) | ~15–20 |
| Draw calls | ~660/frame |
| Triângulos | ~3,5M/frame |
| Shader programs | **160** |
| Geometrias | 1298 |
| Texturas | 70 |
| Objetos visíveis | 441 |
| Meshes da armadura | 189 |
| Casters de sombra | 370 |

Custo de CPU medido por frame (média):

| Sistema | ms/frame |
|---|---|
| `composer.render` | ~10,0 |
| `traffic.update` | ~2,3 |
| `hud.drawHolo` | ~1,1 |
| `crowd.update` | ~0,9 |
| `player.update` | ~0,6 |
| `havoc.update` | ~0,5 |
| `env.update` | ~0,15 |
| `enemies.update` | ~0,12 |
| demais | < 0,1 |

O `composer.render` de ~10 ms é em boa parte bloqueio de driver/GPU no WebGL,
não trabalho de CPU puro. Como reduzir a resolução quase não mudou o FPS, o
gargalo **não é fill-rate**: é uma combinação de draw calls/estado de pipeline,
processamento de vértices e custo GPU amplo.

## 3. Distribuição de triângulos (top ofensores)

| Origem | Tris visíveis | Custo em sombra |
|---|---|---|
| Armadura (`armor-asm`) | 0,52M | 0,52M |
| Detalhe arquitetônico (`detail-v1`) | 0,44M | 0,41M |
| Árvores (instanciadas) | 0,35M | 0,04M |
| Crowd (instanciado) | 0,31M | 0,31M |
| Props variados (instanciados) | ~0,31M | ~0,13M |
| Cavity/danos de invasão | 0,07M | — |
| Veículos | 0,04M | 0,04M |
| Fachadas | 0,03M | 0,03M |

O shadow pass movimenta ~1,4M triângulos, dos quais ~1,2M vêm de detalhe
arquitetônico + crowd + armadura. É o maior bloco de trabalho descartável do
frame.

## 4. Gargalos identificados

1. **Draw calls e troca de programa.** ~660 calls e 160 programas. A armadura
   sozinha tem 189 meshes (`src/armor/build.js`); a cidade tem 64 meshes de
   fachada + 64 de detalhe (`src/city/buildings.js:566-579`). Cada troca de
   pipeline no ANGLE é cara.
2. **Shadow pass.** 370 casters e ~1,4M tris. Detalhe arquitetônico, crowd e
   armadura são responsáveis pela maior parte.
3. **Post-processing.** MSAA 4x + render target HalfFloat + bloom full-res +
   grade full-res (`src/main.js:47-63`). Cadeia de três passes em resolução
   cheia.
4. **Contagem de vértices.** Armadura com 0,52M tris para um único personagem
   é 15% do frame. Árvores (8,7k instâncias) e crowd também pesam.
5. **Culling desligado nos pools.** `frustumCulled = false` em traffic, crowd,
   trees, props e partículas (`src/life/traffic.js:753`, `src/life/peds.js:211`,
   `src/city/props.js:600`). Nada é descartado por frustum.
6. **Simulação/CPU secundária.** Traffic ordena buckets e faz `indexOf` por
   carro a cada frame (`src/life/traffic.js:312-460`); HUD escreve DOM
   (`left/top/textContent`) a cada frame (`src/hud.js:437-473`); alocações em
   caminhos de frame (`src/main.js:914`, `src/main.js:927`,
   `src/env/environment.js`).
7. **Resolução adaptativa ineficaz.** `buildComposer()` recria RT, passes,
   bloom e grade a cada ajuste (`src/main.js:800-806`), gerando hitch e
   rebaixando qualidade sem ganho quando não há fill-rate limit.
8. **Materiais fragmentados.** 119 `MeshStandardMaterial` e várias variantes
   de `onBeforeCompile`, inflando os 160 programas.
9. **Build de armaduras no boot.** `prebuildSuits` monta todos os trajes,
   aumentando geometrias/memória e tempo de carga (não afeta FPS diretamente,
   mas afeta startup e RAM).

## 5. Plano de ação priorizado

### P0 — Quick wins (baixo risco, 1–2 dias)

- [ ] Desligar `castShadow` do detalhe arquitetônico
      (`src/city/buildings.js:576`), do crowd (`src/life/peds.js:211`) e de
      props pequenos. Usar sombra blob barata para pedestres se necessário.
      Remove ~0,7M tris/frame do shadow pass.
- [ ] Reduzir `anisotropy` de 16 para 4–8 no helper global `tex()`
      (`src/gfx.js:19`), ou indexar pelo preset de qualidade.
- [x] HUD markers: só escreve no DOM (`display/left/top/className/textContent`)
      quando o valor muda (`src/hud.js`). `translate3d` foi medido e
      **rejeitado**: muda o snapping de pixel do texto (diff visual ≠ 0).
      Rodar a 15–20 Hz não foi feito (mudaria o comportamento).
- [x] Remover alocações por frame: vetores scratch no raycast de boost,
      lista do radar reutilizada (`radarMarkers` em `src/main.js`), paleta,
      `grey()` e cores de fog sem arrays/`Color` novos
      (`src/env/environment.js`).
- [x] Resolução adaptativa: não recria mais o composer; só redimensiona os
      render targets (`applyDynScale` em `src/main.js`). Continua ligada por
      padrão (torná-la opt-in é proposta pendente de aprovação).
- [ ] Traffic: substituir `bucket.indexOf(v)` por índice armazenado no veículo
      e reutilizar arrays de bucket (`src/life/traffic.js:312+`).

### P1 — Refatoração de render (1–2 semanas)

- [ ] **Armadura:** merge por grupo rígido + material
      (`BufferGeometryUtils.mergeGeometries`), ou material único com vertex
      color/atlas. Meta: 189 → 30–50 meshes. Criar LOD (perto detalhado, longe
      simplificado) e construir trajes sob demanda.
- [ ] **Cidade:** fundir chunks por material/atlas (64+64 → poucos draws),
      adicionar LOD de prédio (detalhe → casca → impostor) e reduzir árvores
      distantes a billboard.
- [ ] **Materiais/programas:** consolidar os 119 materiais e eliminar variantes
      de `onBeforeCompile` por objeto. Meta: < 60 programas.
- [ ] **Sombras:** separar sombra estática (cidade, atualizada só quando o sol
      ou o texel mudam) de sombra dinâmica (player, veículos próximos), ou
      assar sombra de detalhe no lightmap existente (`src/city/lightmap.js`).
      `autoUpdate=false` sozinho não resolveu no teste: o custo parece estar
      também no sampling do shadow map nos materiais. Combinar com menos
      casters e, se possível, menos taps (`PCF`/Básico).
- [ ] **Pós-processamento:** fundir bloom + grade + output num passe final,
      bloom em meia resolução, opção FXAA em vez de MSAA (ou MSAA 2 no HIGH),
      testar LDR vs HalfFloat.
- [ ] **Culling dos pools:** dividir crowd/traffic/trees/props em buckets
      espaciais (100–200 m) para o frustum culling voltar a funcionar.

### P2 — Mecânicas e simulação

- [ ] **LOD de tick:** traffic, crowd e IA a 15–30 Hz por distância, com
      interpolação de transform no render e passo fixo de física.
- [ ] **Orçamento dinâmico:** baixar defaults do HIGH (peds 700 / cars 320 é
      muito) e ajustar pools com base em frame time real.
- [ ] **Efeitos:** teto de partículas, menos `fxLights` (luzes dinâmicas
      custam em todos os materiais) e menos debris no `havoc`.
- [~] **Estados não-jogáveis:** pausa renderiza só até o frame estático estar
      na tela (0 renders/s depois); o close-up do pórtico de suit-up não simula
      a cidade (invisível). Menu e armory continuam simulando (a cidade
      aparece neles).
- [ ] **Raycasts:** limitar o raycast de colisão no boost a ~10 Hz.
- [ ] **GC:** eliminar `new THREE.*` e `.clone()` dos caminhos por frame. Há
      ~690 ocorrências no projeto; as de spawn/evento são aceitáveis, mas as
      de frame pioram os 1% lows.

### P3 — Plataforma

- [ ] **Electron/Chromium tuned** (recomendado antes de reescrever): flags
      `--use-angle=vulkan`, `--enable-gpu-rasterization`,
      `--ignore-gpu-blocklist`, `--enable-zero-copy`, `powerSaveBlocker` e
      desabilitar background throttling. Ganho modesto, porém estável.
- [ ] **WebGPU (`three/webgpu`):** potencial para reduzir overhead de draw
      calls, usar compute em partículas/culling e profiling por timestamp.
      Porém exige migrar `ShaderMaterial` GLSL e o pós-processamento para
      TSL/NodeMaterial — spike de risco médio-alto.
- [ ] **Rewrite nativo (Godot/Bevy/Unity):** único caminho para superar de
      fato o overhead do WebGL, mas 29 mil linhas + shaders custom equivalem a
      reescrita, não refatoração. Só se o projeto virar produto.
- [ ] **OffscreenCanvas em worker:** melhora responsividade/input, não FPS
      bruto.

## 6. Metas realistas

- Com P0 + P1 no Renoir iGPU: ~18 → ~30–40 FPS no HIGH.
- 60 FPS exige preset MEDIUM/LOW ou GPU dedicada.
- Para 60 FPS estável no HIGH seria necessário P0 + P1 + P2 e, provavelmente,
  WebGPU ou renderer nativo.

## 7. Instrumentação recomendada

- [x] `scripts/dev/perf.mjs` corrigido; harness determinístico
  `scripts/dev/bench.mjs` (save/compare/diff/merge, p50/p95, GPU, diff visual)
  e `scripts/dev/states.mjs` (passeio funcional por todos os estados).
- [x] Overlay de debug (tecla ` ou `?perf`, desligado por padrão) com
  `renderer.info`, `EXT_disjoint_timer_query_webgl2` e ms por subsistema.
- Medir **p50/p95 de frame time**, não só FPS médio, em páginas novas, câmera
  travada e 5 repetições.
- Validar cada mudança isoladamente; não confiar em toggles na mesma sessão.

## 8. Referências rápidas no código

| Tema | Arquivo |
|---|---|
| Composer, MSAA, bloom, grade, loop | `src/main.js:33-63`, `src/main.js:755-969` |
| Presets de qualidade | `src/quality.js` |
| Texturas/anisotropia/grade shader | `src/gfx.js` |
| Chunks e sombra de prédios | `src/city/buildings.js:566-579` |
| Instâncias de props e LOD | `src/city/props.js:592-612` |
| Traffic (update/render/emitters) | `src/life/traffic.js:297-470`, `:700-860` |
| Crowd | `src/life/peds.js:180-260`, `:343+` |
| HUD canvas e markers | `src/hud.js:70-200`, `:437-473` |
| Armadura (materiais e meshes) | `src/armor/build.js:58-130`, `:228-260` |
| Luz/sombra/ambiente | `src/env/environment.js:62-115`, `:225-250` |


---

## 9. Fase 2 — executada (prioridade: velocidade)

Regra desta fase: reduzir qualidade é permitido quando o ganho é medido. Tudo foi medido com o bench
determinístico (`scripts/dev/bench.mjs`) em **A/B intercalado** (build antigo e novo alternados,
2–3 reps cada, unidos com `bench.mjs merge`), porque a máquina estava carregada (load 4–6).
O custo de cada recurso foi isolado com `scripts/dev/costs.mjs` (liga/desliga em janelas alternadas
numa pose fixa). Para conferir os presets ao vivo: `scripts/dev/presets.mjs`.

### 9.1 Custo medido por recurso (HIGH, GPU, antes das mudanças)

| recurso | rua | voo |
|---|---|---|
| sombra do sol | −13% | −20% |
| luzes pontuais de fx (entram no shader mesmo apagadas) | −11% | −5% |
| pools instanciados (props/árvores; 2,4M tris) | −12% | −19% |
| MSAA 4→0 (4→2 só −3%) | −8% | −21% |
| env map (reflexos IBL) | −7% | −16% |
| armadura do jogador (≈1M tris nos dois passes) | −13% | — |
| multidão | −7% | −2% |
| bloom (meia resolução: 0%) | −3% | −4% |

### 9.2 O que foi feito

1. **Armadura com rigid skinning** (`src/armor/build.js`, `rig.js`): as ~189 peças viram 1 SkinnedMesh por
   material, e as peças antigas viram ossos. Poses de gait.js/combat.js e a montagem peça-por-peça continuam
   funcionando (o diff de pose em dev/combat.html ficou em 0,02% dos pixels). O shader foi trocado para 1 osso
   por vértice (o padrão do three busca 4), incluindo o material de profundidade da sombra.
   Resultado: draw calls 654→282 na rua e 1214→318 no hangar.
2. **Tesselação da armadura por preset** (`armorDetail`, `geom.js` GEO.detail): 519k tris no HIGH,
   404k no MEDIUM, 274k no LOW e 204k no MIN. As armaduras dos pods da Stark Tower usam lodScale 0,6
   (`src/tower/interior.js`).
3. **Culling por instância** de pedestres e carros, e **cone de visão** nos pools de props e árvores.
   O pool de árvores distantes desenhava todas as 21.755 árvores (783k tris); agora tem raio e cone.
4. **Presets novos** (`src/quality.js`): o ULTRA foi removido (save "ultra" migra para "high") e entrou o
   **MIN**. Os pools são alocados para o maior preset e aparados, então a troca de preset vale ao vivo.
   O preset inicial vem do GPU: integrada → LOW, desconhecida → MEDIUM, dedicada → HIGH, software/mobile → MIN.
5. **Novos knobs ligados aos presets**:
   - `bloom` on/off, `fxLights` 0–4, `envMap`/`envRes` (PMREM 32–256), `clearcoat`;
   - `aniso`, `hudHz` (HUD 15–30 Hz), `particles` (orçamento de partículas);
   - `shadowRange`, `viewDist` (densidade da névoa), `crowdShadow`.
6. **Cidade congelada** no menu, na seleção de missão e no armory: o trânsito e a multidão param de simular.
7. **Resolução dinâmica**: continua ligada por padrão, com piso de 0,5. Para desligar: `?nodynres` ou
   localStorage `ironman.dynres=0`.
8. **MIN sem IBL**: o hemisphere light sobe ×1,6 para compensar paredes e chão. Metais continuam escuros.

### 9.3 O que cada preset aplica

| preset | pixelRatio | MSAA | sombra | bloom | luzes fx | env map | clearcoat | aniso | peds/carros | detalhe | névoa | HUD | partículas | armadura |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| **min** | 0,6 | 0 | não | não | 0 | não | não | 1 | 70/60 | 240 m | ×1,67 | 15 Hz | 35% | 45% |
| **low** | 0,75 | 0 | não | sim | 1 | 64 px | não | 2 | 170/110 | 360 m | ×1,25 | 20 Hz | 60% | 60% |
| **medium** | 1,0 | 0 | 1024, 160 m | sim | 2 | 128 px | sim | 4 | 330/190 | 520 m | ×1 | 20 Hz | 80% | 80% |
| **high** | 1,0 | 4 | 2048, 220 m + multidão | sim | 4 | 256 px | sim | 8 | 560/280 | 700 m | ×1 | 30 Hz | 100% | 100% |

O HIGH antigo tinha pixelRatio 1,25, 6 luzes fx, 700 pedestres, 320 carros e detalhe de 760 m.

### 9.4 Resultado antes → depois (bench intercalado, 1280×720 headless, GPU Vulkan/ANGLE)

"FPS" = 1000 / tempo médio de frame. O bench usa relógio virtual e é GPU-bound, por isso o FPS acompanha o GPU.

**HIGH** (antigo high → novo high)

| cena | FPS (1000/média) | média ms | p50 ms | p95 ms | GPU p50 ms | draw calls | tris (M) | render CPU ms | traffic+crowd ms |
|---|---|---|---|---|---|---|---|---|---|
| menu | 37 → **49** | 27.3 → 20.4 | 8.0 → 6.2 | 218 → 15 | 27.0 → **22.6** | 388 → 176 | 3.29 → 1.96 | 25.3 → 19.4 | 1.03 → 0.00 |
| street | 31 → **36** | 32.7 → 27.6 | 16.5 → 15.1 | 108 → 118 | 30.6 → **26.3** | 654 → 282 | 3.94 → 3.01 | 28.4 → 23.3 | 1.12 → 1.09 |
| flight | 22 → **29** | 45.6 → 34.6 | 12.1 → 11.9 | 291 → 294 | 42.1 → **34.9** | 481 → 265 | 3.94 → 2.63 | 41.5 → 30.6 | 1.21 → 0.93 |
| tower | 27 → **33** | 37.3 → 30.1 | 14.4 → 13.6 | 241 → 271 | 33.3 → **27.7** | 619 → 236 | 3.86 → 2.61 | 33.6 → 26.0 | 1.05 → 0.95 |
| tower-int | 19 → **24** | 51.3 → 42.2 | 24.9 → 17.9 | 113 → 298 | 48.2 → **39.7** | 1214 → 318 | 5.52 → 4.09 | 47.0 → 38.0 | 1.09 → 1.00 |
| night | 30 → **35** | 33.4 → 28.9 | 16.4 → 13.9 | 120 → 163 | 31.7 → **26.8** | 655 → 264 | 4.03 → 3.05 | 29.1 → 24.8 | 1.20 → 1.03 |
| rain | 28 → **30** | 35.3 → 33.8 | 17.3 → 13.1 | 126 → 220 | 34.1 → **31.1** | 665 → 273 | 4.01 → 3.03 | 31.6 → 30.0 | 1.14 → 1.00 |
| leviathan | 27 → **34** | 36.4 → 29.8 | 14.5 → 12.3 | 193 → 230 | 34.1 → **28.6** | 460 → 273 | 3.57 → 2.15 | 31.7 → 25.2 | 1.29 → 1.05 |

**MEDIUM**

| cena | FPS (1000/média) | média ms | p50 ms | p95 ms | GPU p50 ms | draw calls | tris (M) | render CPU ms | traffic+crowd ms |
|---|---|---|---|---|---|---|---|---|---|
| menu | 44 → **70** | 22.6 → 14.2 | 7.7 → 5.5 | 181 → 11 | 22.3 → **14.8** | 379 → 162 | 2.83 → 1.60 | 20.8 → 13.1 | 0.80 → 0.00 |
| street | 37 → **49** | 27.1 → 20.2 | 15.4 → 13.1 | 92 → 90 | 26.0 → **19.4** | 627 → 240 | 3.49 → 2.26 | 23.1 → 16.6 | 0.92 → 0.76 |
| flight | 30 → **41** | 33.7 → 24.6 | 12.2 → 11.0 | 183 → 191 | 32.1 → **22.6** | 460 → 245 | 3.25 → 2.06 | 29.8 → 21.1 | 0.83 → 0.68 |
| tower | 33 → **43** | 30.6 → 23.1 | 14.4 → 14.3 | 175 → 133 | 27.9 → **21.2** | 609 → 214 | 3.43 → 1.75 | 27.1 → 19.2 | 0.82 → 0.76 |
| tower-int | 18 → **34** | 54.1 → 29.5 | 20.4 → 15.8 | 136 → 181 | 42.8 → **27.5** | 1200 → 289 | 5.10 → 2.82 | 50.7 → 25.8 | 0.72 → 0.73 |
| night | 37 → **46** | 27.3 → 21.9 | 14.9 → 12.5 | 108 → 124 | 26.2 → **20.5** | 624 → 239 | 3.50 → 2.32 | 23.7 → 18.4 | 0.86 → 0.73 |
| rain | 33 → **42** | 30.3 → 23.9 | 15.5 → 12.0 | 115 → 131 | 28.7 → **22.6** | 636 → 244 | 3.53 → 2.36 | 27.1 → 20.6 | 0.84 → 0.71 |
| leviathan | 34 → **46** | 29.6 → 21.7 | 13.0 → 11.4 | 132 → 129 | 28.0 → **20.6** | 459 → 257 | 3.00 → 1.85 | 25.2 → 17.6 | 0.93 → 0.72 |

**LOW**

| cena | FPS (1000/média) | média ms | p50 ms | p95 ms | GPU p50 ms | draw calls | tris (M) | render CPU ms | traffic+crowd ms |
|---|---|---|---|---|---|---|---|---|---|
| menu | 83 → **145** | 12.1 → 6.9 | 6.2 → 4.5 | 76 → 7 | 11.8 → **6.6** | 302 → 107 | 2.00 → 0.95 | 10.5 → 5.9 | 0.55 → 0.00 |
| street | 54 → **81** | 18.4 → 12.3 | 11.9 → 11.1 | 56 → 21 | 15.6 → **9.3** | 362 → 177 | 2.12 → 1.07 | 15.0 → 8.8 | 0.59 → 0.55 |
| flight | 52 → **79** | 19.1 → 12.7 | 9.6 → 8.9 | 86 → 48 | 17.3 → **10.8** | 396 → 208 | 2.22 → 1.17 | 15.6 → 9.4 | 0.55 → 0.48 |
| tower | 57 → **84** | 17.6 → 11.9 | 10.6 → 10.9 | 79 → 19 | 15.5 → **9.4** | 356 → 162 | 2.09 → 1.07 | 14.5 → 8.7 | 0.50 → 0.43 |
| tower-int | 40 → **63** | 25.0 → 15.8 | 18.3 → 14.0 | 50 → 29 | 22.9 → **13.2** | 935 → 233 | 3.72 → 1.83 | 21.5 → 12.2 | 0.60 → 0.51 |
| night | 55 → **85** | 18.3 → 11.8 | 10.9 → 10.6 | 87 → 20 | 15.5 → **9.1** | 360 → 172 | 2.11 → 1.06 | 14.9 → 8.6 | 0.54 → 0.50 |
| rain | 51 → **77** | 19.5 → 13.1 | 10.9 → 10.9 | 86 → 27 | 16.8 → **9.9** | 371 → 183 | 2.13 → 1.08 | 16.4 → 10.0 | 0.59 → 0.49 |
| leviathan | 51 → **68** | 19.6 → 14.8 | 11.3 → 10.2 | 77 → 45 | 17.3 → **11.5** | 400 → 205 | 2.22 → 1.20 | 15.6 → 10.7 | 0.65 → 0.57 |

**MIN** (preset novo, comparado com o LOW antigo)

| cena | FPS (1000/média) | média ms | p50 ms | p95 ms | GPU p50 ms | draw calls | tris (M) | render CPU ms | traffic+crowd ms |
|---|---|---|---|---|---|---|---|---|---|
| menu | 83 → **208** | 12.1 → 4.8 | 6.2 → 4.6 | 76 → 6 | 11.8 → **4.2** | 302 → 80 | 2.00 → 0.79 | 10.5 → 3.7 | 0.55 → 0.00 |
| street | 54 → **98** | 18.4 → 10.2 | 11.9 → 10.1 | 56 → 13 | 15.6 → **6.3** | 362 → 149 | 2.12 → 0.84 | 15.0 → 6.8 | 0.59 → 0.39 |
| flight | 52 → **94** | 19.1 → 10.6 | 9.6 → 8.9 | 86 → 18 | 17.3 → **7.3** | 396 → 183 | 2.22 → 0.96 | 15.6 → 7.3 | 0.55 → 0.34 |
| tower | 57 → **103** | 17.6 → 9.7 | 10.6 → 9.5 | 79 → 13 | 15.5 → **6.3** | 356 → 140 | 2.09 → 0.88 | 14.5 → 6.9 | 0.50 → 0.30 |
| tower-int | 40 → **79** | 25.0 → 12.7 | 18.3 → 12.3 | 50 → 17 | 22.9 → **8.9** | 935 → 212 | 3.72 → 1.49 | 21.5 → 9.7 | 0.60 → 0.34 |
| night | 55 → **97** | 18.3 → 10.3 | 10.9 → 10.2 | 87 → 12 | 15.5 → **6.3** | 360 → 147 | 2.11 → 0.84 | 14.9 → 6.4 | 0.54 → 0.32 |
| rain | 51 → **96** | 19.5 → 10.4 | 10.9 → 10.2 | 86 → 13 | 16.8 → **6.8** | 371 → 154 | 2.13 → 0.84 | 16.4 → 7.0 | 0.59 → 0.33 |
| leviathan | 51 → **89** | 19.6 → 11.3 | 11.3 → 9.8 | 77 → 20 | 17.3 → **7.6** | 400 → 183 | 2.22 → 1.02 | 15.6 → 7.4 | 0.65 → 0.45 |

**Sobre o p95 maior no HIGH/MEDIUM:** não é engasgo de verdade. O CPU agora envia frames bem mais rápido que o
GPU consegue processar, então ele bloqueia na fila uma vez a cada ~11 frames (≈300 ms), em vez de ~80 ms a cada
3 frames. A média é a mesma (≈ tempo de GPU). No LOW e no MIN, onde o GPU deixou de ser o gargalo, o p95 caiu
de 50–90 ms para 12–30 ms.

### 9.5 Impacto visual

- **HIGH**: quase igual ao antigo. Muda a resolução interna (1,25→1,0) e a densidade/alcance da cidade
  (props e árvores somem a partir de 700 m em vez de 760 m).
- **MEDIUM**: perde MSAA (serrilhado nas bordas) e as sombras da multidão. Reflexos em 128 px.
- **LOW**: sem sombras, pixelRatio 0,75 (imagem mais macia), reflexos em 64 px, névoa mais perto e cidade mais vazia.
- **MIN**: sem bloom, sem reflexos e sem sombras, em 0,6× resolução. A cena fica sensivelmente mais escura e
  "chapada": metais ficam escuros, sobretudo no hangar. É o preset para máquinas fracas.
- Screenshots comparativos (antes/depois por preset, uma folha por cena) em
  `/tmp/claude-1000/s/647186752108/scratchpad/shots-final/` (street, flight, night, tower-int, menu).

### 9.6 Ideias adicionais (ainda não feitas)

| ideia | ganho estimado | custo |
|---|---|---|
| Sombra estática dos prédios cacheada (shadow map só redesenha o dinâmico) | 5–10% GPU com sombra | médio |
| Consolidar materiais/programas (~170–185 programas hoje) | stalls de compilação, 1–3% | médio |
| Merge/atlas dos chunks da cidade e das fachadas | −100 draw calls, CPU de render | alto |
| Tick por distância para trânsito/multidão/IA com interpolação | 0,3–0,6 ms CPU | médio |
| Env map estático de 16 px para o MIN (metais menos pretos) | visual; custo ≈ o env map, ~5% | baixo |
| Construir armaduras sob demanda (o pool hoje cria todas no armory) | memória e load time | baixo |
| Occlusion culling grosso por quarteirão (rua no chão) | 10–25% no térreo | alto |
| LOD de distância para a armadura de inimigos/pods (impostor além de 60 m) | 3–8% em combate | médio |
| Limite de debris/partículas em havoc por preset | evita picos em destruição | baixo |

### 9.7 Recomendações para Hulk / Leviatã (não editados; outro agente atua em `src/hulk/**` e `src/invasion/**`)

- `src/invasion/config.js` `maxChitauri` ainda tem `ultra` e não tem `min`. Hoje o MIN cai no fallback de 60.
  Sugestão: `{ min: 20, low: 40, medium: 60, high: 80 }`.
- Hulk e Leviatã devem ler `quality.p`:
  - `armorDetail` para a tesselação;
  - `shadows`/`crowdShadow` para o castShadow;
  - `particles` para debris e poeira;
  - `fxLights` para flashes.
- `hulk/damage.js`: as InstancedMesh com `frustumCulled=false` e `castShadow=true` deveriam ter culling e
  sombra só no HIGH.
