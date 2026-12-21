# Handoff — estado em 21/12/2026

## Feito (branch `wanted-system`, ainda não mesclado no `main`)
- Sistema de procurado de 5 níveis em `src/world/wanted/` (polícia → militar → S.H.I.E.L.D. + Viúva Negra/Gavião → Hulk + Thor). Ajustes de pontos, limiares e tempos de fuga em `src/world/wanted/table.js`. Contrato e mapa de sistemas: `src/world/wanted/CONTRACT.md`, `ARCH_NOTES.md`.
- Dev: `__GAME__.wanted.dev.setLevel(n)` no console. Testes: `scripts/dev/wanted_{core,ground,air,heroes,accept}.mjs` (servidor via `scripts/dev/vite.nohmr.config.js`).
- Dash lateral no voo turbo (A/D) em `src/player.js` (`_updateRoll`).
- Holofote do helicóptero desligado (`air_heli.js`, `if (false && …)`).
- Alcance do som da perseguição reduzido: sirenes 2 mais próximas < 100 m (`ground.js`), aeronaves 2 mais próximas < 180 m / jatos < 300 m (`air.js`).

## Pendente
- Playtest do usuário (nada disso foi validado jogando; testes foram headless).
- `wanted_air.mjs` instável por tempo; teste 15b em qualidade alta não foi re-rodado.
- Fuga nos níveis 4/5 leva minutos (ajustar `ESCAPE` em `table.js`).

## Próximo trabalho
- Expansão do Free Roam: `docs/expansao-spec.md` (13 seções). Proposta: começar pela etapa 6 (lojas com porta e interior) + lojas como esconderijo na perseguição: ao entrar, `player.indoors = true` (o core já ignora avistamentos com isso); porta deve bloquear linha de visão (`_los` das unidades de solo); teste extra em `wanted_accept.mjs` (ficar dentro até zerar estrelas e sair limpo). Depois seguir as etapas na ordem do spec.
- Mansão Stark: estilo moderno de encosta inspirado nos filmes, mas com planta e móveis próprios.
- Commits: só o código, sem trailer de coautor (preferência do usuário).
