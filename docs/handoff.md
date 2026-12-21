# Handoff — estado em 21/12/2026

## Feito (branch `wanted-system`, ainda não mesclado no `main`)
- Sistema de procurado de 5 níveis em `src/world/wanted/` (polícia → militar → S.H.I.E.L.D. + Viúva Negra/Gavião → Hulk + Thor). Ajustes de pontos, limiares e tempos de fuga em `src/world/wanted/table.js`. Contrato e mapa de sistemas: `src/world/wanted/CONTRACT.md`, `ARCH_NOTES.md`.
- Dev: `__GAME__.wanted.dev.setLevel(n)` no console. Testes: `scripts/dev/wanted_{core,ground,air,heroes,accept}.mjs` (servidor via `scripts/dev/vite.nohmr.config.js`).
- Dash lateral no voo turbo (A/D) em `src/player.js` (`_updateRoll`).
- Holofote do helicóptero desligado (`air_heli.js`, `if (false && …)`).
- Alcance do som da perseguição reduzido: sirenes 2 mais próximas < 100 m (`ground.js`), aeronaves 2 mais próximas < 180 m / jatos < 300 m (`air.js`).

## Etapa 6 — lojas com porta e interior (branch `claude/loving-fermat-wvr7m3`, sobre `wanted-system`)
- Geração: `shopPodium` (`src/city/archetypes.js`) escava no núcleo do pódio uma sala de 7,6 a 11,6 m para até 1 loja por pódio (835 lojas, chance em `ENTER_CHANCE`). O layout da cidade não muda (nenhum sorteio extra do rng). Colisores: o pódio inteiro é sólido (vitrines não atravessáveis), menos a sala e o vão da porta. A porta é um colisor `tag: 'door'` alternado em runtime.
- Interiores: `src/city/shopRooms.js` (`planRoom`: layout por categoria, reaproveitado pela geometria e pelo runtime). Categorias: cafeteria, padaria, lanchonete, restaurante, roupas, esportes, eletrônicos, mercado, conveniência, farmácia, concessionária, banco (`FIRST HARBOR BANK`) e oficina (`BOLT & PISTON AUTO`); as duas últimas são variantes novas em `shops.js` (`shopVariant`).
- Runtime: `src/world/interiors/` (`ShopInteriors`, falas em `lines.js`, PT em `src/i18n/pt_interiors.js`). E abre/fecha a porta (fecha sozinha 3 s depois). Dentro: `player.indoors = true`; luz = par de spots da torre emprestado (`tower.lend`, sem recompilar shaders); funcionários e clientes (poses novas `sit`/`talk`/`work` em `npcAnim.js`); balcões com pequenos bônus de vida/energia (90 s por loja); TVs liga/desliga com noticiário que mostra as estrelas; caixa eletrônico, provador, produtos, carros.
- Esconderijo: entrar sem ser visto → a perseguição perde o jogador. Visto entrando (avistamento < 1,2 s) → uma unidade de solo a 9 m (viatura: 15 m) da porta por 3,5 s força a porta e chama `sys.reveal()` (novo no core). Porta fechada bloqueia a linha de visão.
- Testes: `SHOP_ONLY=1 node scripts/dev/wanted_accept.mjs <saída>` (checks 16a, 16, 16b).
- Fora do escopo desta etapa: sentar o jogador (não há pose sentada da armadura), elevadores (não há lojas com andar), armários/gavetas.

## Pendente
- Viaturas em estado `lost` às vezes ficam paradas a ~200 m (visto em teste headless): a busca na loja depende de elas chegarem à porta.
- Playtest do usuário (nada disso foi validado jogando; testes foram headless).
- `wanted_air.mjs` instável por tempo; teste 15b em qualidade alta não foi re-rodado.
- Fuga nos níveis 4/5 leva minutos (ajustar `ESCAPE` em `table.js`).

## Próximo trabalho
- Expansão do Free Roam: `docs/expansao-spec.md` (13 seções). Proposta: começar pela etapa 6 (lojas com porta e interior) + lojas como esconderijo na perseguição: ao entrar, `player.indoors = true` (o core já ignora avistamentos com isso); porta deve bloquear linha de visão (`_los` das unidades de solo); teste extra em `wanted_accept.mjs` (ficar dentro até zerar estrelas e sair limpo). Depois seguir as etapas na ordem do spec.
- Mansão Stark: estilo moderno de encosta inspirado nos filmes, mas com planta e móveis próprios.
- Commits: só o código, sem trailer de coautor (preferência do usuário).
