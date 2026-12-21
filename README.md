# IRON MAN — Arc Vanguard

Jogo de Homem de Ferro em mundo aberto, rodando direto no navegador. Voo
completo, combate, uma campanha em capítulos e uma cidade procedural viva com
trânsito, pedestres, crimes, clima e ciclo dia/noite. Feito com Three.js e
**sem arquivos de asset**: todo modelo, textura, animação e efeito sonoro é
gerado em código.

> Projeto de fã, sem fins lucrativos e sem afiliação com a Marvel ou a Disney.

## Rodando

```sh
npm install
npm run dev
```

Abra a URL impressa (padrão http://localhost:5173). A cidade é gerada atrás da
tela de carregamento. No menu, escolha o modo, passe pelo salão de armaduras,
confirme a armadura e clique na tela para capturar o mouse.

Build de produção: `npm run build` (saída em `dist/`, pronta para Vercel ou
qualquer host estático).

## Modos

- **Modo História** — campanha em capítulos com missões, checkpoints e
  desbloqueios de armadura. Capítulos jogáveis:
  1. *Genesis* — da emboscada no deserto ao Mark I, Mark II/III e o chefe final.
  2. *Overload* — circuito de rua, fábrica, Expo e o duelo de chicotes.
  3. *Vingadores* — retorno à cidade, portal na torre, invasão, Leviatã e o
     míssil.
  Os demais capítulos aparecem como "em desenvolvimento".
- **Free Roam** — a cidade inteira aberta, com qualquer armadura desbloqueada,
  quadro de missões, eventos dinâmicos e J.A.R.V.I.S. comentando tudo.
- **Arsenal** — inspeção de todas as armaduras, atributos e como desbloquear.

## Controles (Free Roam)

| Tecla | Ação |
| --- | --- |
| Mouse | Olhar / pilotar |
| W A S D | Impulso (W voa para onde você olha) |
| Espaço | Pular · toque duplo: decolar · em voo (segurar): subir |
| C | Descer / pousar · a pé: andar devagar |
| Shift / Tab | A pé: correr · em voo, Tab: turbo supersônico (gasta o reator) |
| S (em voo) | Freio universal |
| Botão esquerdo | A pé: combo de socos · em voo: repulsores |
| Botão direito (segurar) | Unibeam (carrega → dispara) |
| E | Especial da armadura · dentro da torre: interagir |
| Q | Esquiva |
| L | Quadro de missões (setas + Enter aceita) |
| M | Mapa (clique marca um waypoint) |
| N / K | Próxima missão rastreada / abandonar |
| H | Abrir/fechar o capacete (em solo) |
| V | Primeira pessoa |
| T / Y / O | Avançar hora · trocar clima · trocar qualidade gráfica |
| Esc / P | Pausa |

## Armaduras

Dez armaduras, cada uma montada proceduralmente a partir de placas curvas e
chanfradas sobre um corpo articulado (~90 pivôs, ~170 peças): mãos de cinco
dedos, abdômen segmentado, flaps nas costas e panturrilhas. Elas diferem em
geometria, não só em cor (reator, segmentação, volume, extras):

Mark II · Mark III · Mark VI · Mark VII · Mark XLII · Mark L (nanotech) ·
Mark LXXXV · War Machine · Hulkbuster · Shadow Protocol (furtiva)

Cada uma tem um especial próprio no **E** (micro-mísseis, ataque preênsil,
array de lasers nano, canhão nano, artilharia pesada, golpe sísmico, blitz
fantasma). Armaduras de placas se montam peça por peça; as nanotech crescem a
partir do reator.

## A cidade

- Malha viária com avenidas, bulevares e ruas, semáforos, rotatória, ponte
  pênsil, via expressa elevada e túneis.
- Distritos: arranha-céus no centro, comercial, residencial, casas de tijolo,
  zona industrial, parques e praças. Janelas com *interior mapping* (salas de
  verdade atrás do vidro, acesas à noite).
- Trânsito que obedece sinais, com dano progressivo em veículos (amassados →
  fumaça → fogo → carcaça). Pedestres reagem ao voo baixo, a tiros e a
  explosões e fogem — ninguém morre.
- Eventos dinâmicos: assaltos, perseguições, comboios, resgates, incêndios,
  acidentes, gangues e bases, vilões, operação paramilitar, apagão, tempestade
  e uma criatura gigante. Postos de saúde para atendimento de feridos.
- Torre Stark jogável: lobby, laboratório de P&D e arsenal com cápsulas de
  armadura e gantry de vestir.
- Clima: limpo, nublado, chuva, tempestade com raios e neblina. Um dia completo
  dura cerca de 24 minutos.

## Áudio e voz

- Motor de áudio sintetizado e espacializado (propulsores, armas, trânsito,
  cidade), com governador para evitar travadas.
- J.A.R.V.I.S. com voz neural (Piper, em inglês e português) gerada localmente
  num worker. Os modelos são baixados uma vez e ficam em cache.
- Trilha de fundo opcional, com volume próprio nas configurações.
- Interface e falas em inglês e português.

## Mapa do código

| Caminho | O quê |
| --- | --- |
| `src/main.js` | Boot, loop principal, menus e troca de modos |
| `src/player.js`, `src/flightProfile.js` | Movimento a pé e em voo |
| `src/armor/`, `src/suits.js` | Kit de placas, construtor de armaduras, rig e marcha |
| `src/armorhall.js`, `src/suitup/` | Salão de armaduras e gantry de vestir |
| `src/combat/`, `src/weapons.js` | Combate, unibeam e especiais |
| `src/city/` | Layout, ruas, shader de fachada, prédios, marcos, colisão |
| `src/env/` | Céu, clima, dia/noite, chuva, raios |
| `src/life/` | Trânsito, multidão e dano a civis/veículos |
| `src/world/` | Eventos dinâmicos, atividades, reputação |
| `src/missions.js` | Quadro de missões do Free Roam |
| `src/tower/` | Torre Stark (planta, interior, elevadores, arsenal) |
| `src/story/` | Modo História: runtime, campanha, missões, atores, cenários |
| `src/invasion/`, `src/giant/`, `src/hulk/`, `src/paramil/` | Invasão, criatura gigante, Hulk aliado, paramilitares |
| `src/audio.js`, `src/jarvisVoice.js`, `src/voice/`, `src/music.js` | Áudio, voz do J.A.R.V.I.S. e música |
| `src/wasm/`, `cpp/` | Kernels de geometria em WASM |
| `src/i18n/` | Traduções |
| `src/quality.js` | Presets gráficos (Mínimo, Baixo, Médio, Alto) |

## Desenvolvimento

- Servidor de testes: `npx vite --port 5199`
- `npm run smoke` — teste headless: inicia o jogo, voa, atira, inicia missão e
  tira screenshots (`SHOTS=pasta` define a saída).
- `scripts/dev/*.mjs` — testes e sondas por sistema (missões, trânsito, voz,
  música, salão de armaduras, desempenho…).
- `dev/*.html` — visualizadores isolados (armaduras, cidade, combate, Hulk,
  vilões), por exemplo `/dev/armor.html?suits=mk7,mk42&rot=0.6` ou
  `/dev/city.html?h=21&w=storm&pos=0,60,300&look=0,40,0`.
- Atalhos de URL: `?unlockall` libera todas as armaduras;
  `/?story=im1-m4&cp=hall` abre direto numa missão/checkpoint.

## Licença

Veja [LICENSE](LICENSE).
