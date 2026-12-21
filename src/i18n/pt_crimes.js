// Crimes, pursuits, rescues, emergencies, gangs (src/world/events). Key = English text, value = pt-BR.
const BASE = {
"(optional)": "(opcional)", "Arrest or neutralize the crew": "Prenda ou neutralize o bando", "Stop it within 60 s of engaging": "Pare-o em até 60 s após engajar", "Don't let the getaway vehicle leave": "Não deixe o veículo de fuga partir", "{0} m {1} · IN PROGRESS · K ABANDON": "{0} m {1} · EM ANDAMENTO · K ABANDONAR", "Engaged.": "Engajado.",
"A CIVILIAN WAS HIT": "UM CIVIL FOI ATINGIDO", "A GANG CAR GOT AWAY": "UM CARRO DA GANGUE ESCAPOU", "A WORKER WAS LOST": "UM TRABALHADOR SE PERDEU",
"A boat on the river is on fire and sinking. Lift the people off the deck and take them to the bank.": "Um barco no rio está em chamas e afundando. Tire as pessoas do convés e leve-as à margem.",
"A burst main is flooding a street. People are stuck on car roofs: clear the blocked drain and carry them to dry ground.": "Uma adutora estourada alaga uma rua. Pessoas estão presas em tetos de carros: desobstrua o bueiro e leve-as ao seco.",
"A cash-in-transit truck was blown open on the street.": "Um carro-forte foi explodido no meio da rua.",
"A convoy of armed escorts is moving stolen cargo. Cripple the lead truck.": "Um comboio com escolta armada transporta carga roubada. Imobilize o caminhão da frente.",
"A crash on the bridge left a car dangling over the edge. Pull the people out before it falls.": "Uma batida na ponte deixou um carro pendurado na beirada. Tire as pessoas antes que caia.",
"A crew is fleeing in a car and shooting from the windows. Stop the vehicle.": "Um bando foge de carro atirando pelas janelas. Pare o veículo.",
"A crew is smashing the display cases of a jewellery store.": "Um bando quebra as vitrines de uma joalheria.",
"A damaged crane is leaning over a street. Hold it steady and keep people out of the fall zone.": "Um guindaste danificado se inclina sobre uma rua. Segure-o firme e tire as pessoas da zona de queda.",
"A fuel tanker is on fire next to a depot. Destroy the burning tank and pull the crew out.": "Um caminhão-tanque pega fogo ao lado de um depósito. Destrua o tanque em chamas e retire a equipe.",
"A fuel-drum store is burning inside a warehouse. Destroy the drums feeding the fire and evacuate the workers.": "Um estoque de tambores de combustível queima dentro de um galpão. Destrua os tambores que alimentam o fogo e evacue os trabalhadores.",
"A gang car is racing in. Intercept it.": "Um carro da gangue está chegando a toda. Intercepte-o.",
"A gang is trading stolen technology out of two cars. Wreck the goods and stop them leaving.": "Uma gangue negocia tecnologia roubada a partir de dois carros. Destrua a mercadoria e impeça a fuga.",
"A glass elevator is jammed between floors. Force the door and bring the passengers down.": "Um elevador de vidro travou entre andares. Force a porta e desça os passageiros.",
"A hijacked cargo truck is heading for the highway. It is heavy: hit the tyres or the engine.": "Um caminhão de carga sequestrado segue para a rodovia. É pesado: acerte os pneus ou o motor.",
"A hostage was taken": "Um refém foi levado",
"A research facility reactor is venting and exploding. Shut it down by destroying the core before it takes the lab with it.": "O reator de um centro de pesquisa está vazando e explodindo. Desligue-o destruindo o núcleo antes que leve o laboratório junto.",
"A rider weaving through traffic at high speed. Fast, light, easy to lose.": "Um motoqueiro costura o trânsito em alta velocidade. Rápido, leve, fácil de perder.",
"A stolen car is tearing through the streets. Stop it without wrecking it.": "Um carro roubado corta as ruas em disparada. Pare-o sem destruí-lo.",
"A storm brought a tree down on a car. Remove the trunk and carry the passengers out.": "A tempestade derrubou uma árvore sobre um carro. Remova o tronco e carregue os passageiros para fora.",
"A tanker rolled over and is leaking fuel. Break open the cab and carry the driver out before it ignites.": "Um caminhão-tanque tombou e vaza combustível. Abra a cabine e tire o motorista antes que pegue fogo.",
"A transmission pylon is buckling above a block. Brace it before it comes down.": "Uma torre de transmissão está cedendo sobre um quarteirão. Escore-a antes que caia.",
"ALARM CONSOLE": "CONSOLE DO ALARME", "ALARM TRIGGERED": "ALARME DISPARADO", "AMBUSH": "EMBOSCADA", "ARMED ROBBERY": "ASSALTO À MÃO ARMADA",
"ARMORED TRUCK": "CARRO-FORTE", "ARMORED TRUCK HEIST": "ASSALTO A CARRO-FORTE",
"An armed crew is hitting a corner store.": "Um bando armado assalta uma loja de esquina.",
"An armored prototype with a roof gun. Armor is thick; the engine bay is its weak spot.": "Um protótipo blindado com metralhadora no teto. A blindagem é grossa; o motor é o ponto fraco.",
"Armed men are emptying the vault of a bank. Hostages are on the floor.": "Homens armados esvaziam o cofre de um banco. Reféns estão no chão.",
"Armed men are loading a stolen shipment onto a truck at a depot.": "Homens armados carregam uma remessa roubada num caminhão em um depósito.",
"Arrest or neutralize them.": "Prenda ou neutralize-os.",
"BANK ROBBERY": "ASSALTO A BANCO", "BOAT DISABLED": "BARCO IMOBILIZADO", "BOAT PURSUIT": "PERSEGUIÇÃO DE BARCO", "BRIDGE CRASH": "ACIDENTE NA PONTE", "BROKEN": "DESARTICULADA",
"BURNING BOAT": "BARCO EM CHAMAS", "BURNING TANK": "TANQUE EM CHAMAS", "BURNING TANKER": "CAMINHÃO-TANQUE EM CHAMAS", "CARGO TRUCK": "CAMINHÃO DE CARGA",
"CHOP SHOP": "DESMANCHE", "CLANDESTINE CONVOY": "COMBOIO CLANDESTINO", "CLOGGED DRAIN": "BUEIRO ENTUPIDO", "COLLAPSED ENTRANCE": "ENTRADA DESABADA",
"CONTAINER YARD": "PÁTIO DE CONTÊINERES", "CONTRABAND CRATE": "CAIXA DE CONTRABANDO", "CRANE ABOUT TO FALL": "GUINDASTE PRESTES A CAIR", "CRASH ENTRAPMENT": "PRESOS NA FERRAGEM", "CRIMINAL BOAT": "BARCO DOS CRIMINOSOS",
"Carry every victim to the ambulance bay": "Leve cada vítima até a baia de ambulâncias", "Carry the victims out.": "Leve as vítimas para fora.",
"Cause no further structural damage": "Não cause mais danos à estrutura", "Civilian vehicle destroyed": "Veículo civil destruído",
"Clear the fall zone of civilians": "Tire os civis da zona de queda", "Clear the guards": "Elimine os guardas",
"Clear the sky within 50 s of engaging": "Limpe o céu em até 50 s após engajar", "Contain it within 90 s of engaging": "Controle o fogo em até 90 s após engajar",
"Crack the ledger safe (hold beside it)": "Arrombe o cofre do livro-caixa (fique ao lado)",
"Criminals are escaping by boat down the river. Cripple the hull or cut them off.": "Criminosos fogem de barco pelo rio. Danifique o casco ou corte o caminho deles.",
"Cut the alarm console before reinforcements arrive.": "Destrua o console do alarme antes que cheguem reforços.", "Cut the alarm within 25 s": "Corte o alarme em até 25 s",
"DATA CORE": "NÚCLEO DE DADOS", "Data secured.": "Dados obtidos.", "Destroy the contraband": "Destrua o contrabando", "Destroy the stolen tech crates": "Destrua as caixas de tecnologia roubada",
"Destroy the weapon crates": "Destrua as caixas de armas", "Do not destroy civilian vehicles": "Não destrua veículos civis", "Do not let a car escape": "Não deixe nenhum carro fugir",
"ENGINE DOWN": "MOTOR PARADO", "ENTRANCE FOUND": "ENTRADA ENCONTRADA", "ESCORT CAR": "CARRO DE ESCOLTA",
"Enforcers are collecting protection money from a shopkeeper.": "Cobradores extorquem dinheiro de proteção de um lojista.", "Evacuate the workers": "Evacue os trabalhadores",
"FALLEN TREE": "ÁRVORE CAÍDA", "FALLING STEEL PYLON": "TORRE DE AÇO CAINDO", "FALLING STRUCTURE": "ESTRUTURA CAINDO", "FIRE SOURCE DESTROYED": "ORIGEM DO FOGO DESTRUÍDA",
"FOUNDRY YARD": "PÁTIO DA FUNDIÇÃO", "FUEL DRUMS": "TAMBORES DE COMBUSTÍVEL", "FUEL LINE RUPTURED": "LINHA DE COMBUSTÍVEL ROMPIDA", "FUGITIVE RIDER": "MOTOQUEIRO FUGITIVO",
"Find the entrance": "Ache a entrada", "Finish within 120 s of engaging": "Termine em até 120 s após engajar", "Finish within 75 s of engaging": "Termine em até 75 s após engajar", "Finish within 90 s of engaging": "Termine em até 90 s após engajar",
"GAMBLING TABLE": "MESA DE JOGO", "GANG BASE": "BASE DE GANGUE", "GANG CAR": "CARRO DA GANGUE", "GANG OPERATION": "OPERAÇÃO DE GANGUE", "GETAWAY CAR": "CARRO DE FUGA", "GETAWAY PURSUIT": "PERSEGUIÇÃO AO CARRO DE FUGA", "GETAWAY TRUCK": "CAMINHÃO DE FUGA",
"HARBOR KINGS": "REIS DO PORTO", "HIGH": "ALTA", "HOSTILE DRONE": "DRONE HOSTIL",
"Hack the data core (hold beside it)": "Hackeie o núcleo de dados (fique ao lado)", "Hold on.": "Aguente firme.", "Hold the structure until it is secured": "Segure a estrutura até estabilizá-la",
"Hostile drones are strafing a public event in the park. Shoot them down before anyone is hurt.": "Drones hostis atacam um evento público no parque. Derrube-os antes que alguém se machuque.",
"INDUSTRIAL FIRE": "INCÊNDIO INDUSTRIAL", "IT IS COMING DOWN": "ESTÁ CAINDO", "Ines Brandt": "Ines Brandt", "Intercept the reinforcements": "Intercepte os reforços",
"It is leaking and burning.": "Está vazando e pegando fogo.", "It is trapped. Watch the doors.": "Está encurralado. Vigie as portas.",
"JAMMED CAB DOOR": "PORTA DA CABINE EMPERRADA", "JAMMED DOOR": "PORTA EMPERRADA", "JEWELLERY HEIST": "ASSALTO À JOALHERIA",
"Keep every hostage safe": "Mantenha todos os reféns a salvo", "Keep the shopkeeper unharmed": "Mantenha o lojista ileso", "Keep the venue undamaged": "Não danifique o local",
"LEDGER BROTHERS": "IRMÃOS DO LIVRO-CAIXA", "LOCAL REACTION": "REAÇÃO LOCAL", "LOCALIZED FLOODING": "ALAGAMENTO LOCALIZADO", "LOW": "BAIXA", "Lose nobody": "Não perca ninguém",
"MEDIUM": "MÉDIA", "MOTORBIKE FUGITIVE": "MOTOQUEIRO FUGITIVO", "Medics are taking over.": "Os paramédicos assumem a vítima.", "Men were hiding in the containers.": "Homens estavam escondidos nos contêineres.",
"NEON SYNDICATE": "SINDICATO NEON", "Neutralize the crew": "Neutralize o bando", "Neutralize the occupants": "Neutralize os ocupantes", "No secondary explosion": "Nenhuma explosão secundária", "Nobody gets hurt": "Ninguém se fere",
"OCCUPANTS DISMOUNTING": "OCUPANTES DESEMBARCANDO", "OVERTURNED TRUCK": "CAMINHÃO TOMBADO", "Occupants are giving up.": "Os ocupantes estão desistindo.", "One got away.": "Um deles escapou.",
"PARK ATTACK": "ATAQUE NO PARQUE", "PATH CLEAR": "CAMINHO LIVRE", "PROTOTYPE VEHICLE": "VEÍCULO PROTÓTIPO",
"Passengers are trapped in a burning wreck with a jammed door. Break it open and carry them out.": "Passageiros presos em ferragens em chamas com a porta emperrada. Arrombe-a e carregue-os para fora.",
"People are cut off on a mud islet in the river. Fly them one by one to the bank.": "Pessoas isoladas num banco de lama no rio. Leve-as voando, uma por uma, até a margem.",
"People are trapped behind a collapsed entrance. Find the way in, clear the rubble and carry them to safety.": "Pessoas presas atrás de uma entrada desabada. Ache o caminho, remova os escombros e leve-as a um lugar seguro.",
"Pursue it.": "Persiga.", "REACTOR FIRE": "INCÊNDIO NO REATOR", "REINFORCEMENT CAR": "CARRO DE REFORÇO", "REINFORCEMENTS ARRIVE": "REFORÇOS CHEGAM", "REINFORCEMENTS INBOUND": "REFORÇOS A CAMINHO",
"RESCUE OPERATION": "OPERAÇÃO DE RESGATE", "RUBBLE": "ESCOMBROS", "RUST VIPERS": "VÍBORAS DA FERRUGEM", "Raid it within 150 s": "Invada em até 150 s",
"Reach the stranded victims": "Alcance as vítimas encurraladas", "Reach the victims": "Alcance as vítimas", "SECONDARY EXPLOSION": "EXPLOSÃO SECUNDÁRIA", "SERVER LOFT": "LOFT DE SERVIDORES", "SERVER RACK": "RACK DE SERVIDORES", "SEVERE": "SEVERA",
"SHAKEDOWN": "EXTORSÃO", "STOLEN CAR PURSUIT": "PERSEGUIÇÃO A CARRO ROUBADO", "STOLEN CARGO PURSUIT": "PERSEGUIÇÃO A CARGA ROUBADA", "STOLEN PROTOTYPE VEHICLE": "VEÍCULO PROTÓTIPO ROUBADO",
"STOLEN TECH": "TECNOLOGIA ROUBADA", "STOLEN TECH EXCHANGE": "TROCA DE TECNOLOGIA ROUBADA", "STOLEN VEHICLE": "VEÍCULO ROUBADO", "STOREFRONT HOLDUP": "ASSALTO A LOJA", "STORM-HIT BILLBOARD": "OUTDOOR ATINGIDO PELA TEMPESTADE",
"STRANDED ON AN ISLET": "ISOLADOS NUMA ILHOTA", "STRANDED WORKERS": "TRABALHADORES PRESOS", "STUCK GLASS ELEVATOR": "ELEVADOR DE VIDRO TRAVADO", "SUSPECT ESCAPED ON FOOT": "SUSPEITO FUGIU A PÉ", "SYNDICATE DRONE": "DRONE DO SINDICATO",
"Secure it within 40 s of engaging": "Estabilize em até 40 s após engajar", "Shoot down the drones": "Derrube os drones",
"Stolen cars are being stripped in a lot. Take the crew down and recover what you can.": "Carros roubados são desmontados num terreno. Derrube o bando e recupere o que puder.",
"Stop it within 70 s of engaging": "Pare-o em até 70 s após engajar", "Stop it without wrecking it": "Pare-o sem destruí-lo", "Stop the boat": "Pare o barco", "Stop the vehicle": "Pare o veículo", "Stop them.": "Pare-os.",
"Strong wind tore a billboard half off its frame. Secure it before it lands on the street.": "Um vento forte arrancou um outdoor da moldura. Fixe-o antes que caia na rua.",
"TECH STORE RAID": "ASSALTO A LOJA DE TECNOLOGIA", "THE CARS ARE LEAVING": "OS CARROS ESTÃO FUGINDO", "THE GETAWAY VEHICLE IS LEAVING": "O VEÍCULO DE FUGA ESTÁ PARTINDO", "THE GILDED CLUB": "O CLUBE DOURADO", "THE LEDGER SAFE": "O COFRE DO LIVRO-CAIXA",
"THEY SPOTTED YOU": "ELES VIRAM VOCÊ", "TYRE BLOWN": "PNEU ESTOURADO", "Take down the escort cars": "Derrube os carros de escolta", "Take the collector alive": "Capture o cobrador vivo", "Take the drones out faster.": "Derrube os drones mais rápido.",
"Take them to the medic tent.": "Leve-os até a tenda médica.", "The core is getting worse.": "O núcleo está piorando.", "The crew is giving up.": "O bando está desistindo.", "The crew is scrambling.": "O bando está em desespero.",
"The flames are dying down.": "As chamas estão diminuindo.", "The organization has collapsed.": "A organização ruiu.", "The shopkeeper was hurt": "O lojista foi ferido", "The vehicle is losing power.": "O veículo está perdendo potência.",
"The way in is blocked.": "A entrada está bloqueada.", "They are not going quietly.": "Eles não vão se render fácil.",
"Thieves are loading prototype hardware out of a tech store.": "Ladrões carregam hardware de protótipo de uma loja de tecnologia.", "Too late to hold it.": "Tarde demais para segurar.",
"UNSTABLE CORE": "NÚCLEO INSTÁVEL", "VEHICLE BLOCKED": "VEÍCULO BLOQUEADO", "VEHICLE DISABLED": "VEÍCULO IMOBILIZADO", "VICTIM DELIVERED": "VÍTIMA ENTREGUE", "VICTIM SECURED": "VÍTIMA RESGATADA",
"Venue damaged": "Local danificado", "WAREHOUSE FIRE": "INCÊNDIO EM GALPÃO", "WAREHOUSE THEFT": "ROUBO NO GALPÃO", "WEAPONS CRATE": "CAIXA DE ARMAS", "WORKER EVACUATED": "TRABALHADOR EVACUADO",
"Window cleaners are stranded on a broken gondola high on a facade. Lift them down one by one.": "Lavadores de vidro presos numa gôndola quebrada no alto de uma fachada. Desça-os um por um.",
"Wreck the chop-shop stock": "Destrua o estoque do desmanche", "Wreck the gambling tables": "Destrua as mesas de jogo", "Wreck the server racks": "Destrua os racks de servidores",
"arms smuggling": "contrabando de armas", "contraband transport": "transporte de contrabando", "cutting torches and salvaged rifles": "maçaricos e rifles recuperados", "depot protection": "proteção de depósitos",
"facility intrusion": "invasão de instalações", "illegal debt collection": "cobrança ilegal de dívidas", "jammers and drone swarms": "bloqueadores e enxames de drones", "nobody saved": "ninguém foi salvo",
"protection rackets": "extorsão de proteção", "sidearms and muscle": "pistolas e brutamontes", "smuggled shotguns and speedboats": "escopetas contrabandeadas e lanchas", "stolen technology trade": "comércio de tecnologia roubada",
"store shakedowns": "extorsão de lojas", "the boat got away": "o barco escapou", "the site exploded": "o local explodiu", "the structure collapsed": "a estrutura desabou", "vehicle theft": "roubo de veículos",
"Destroy the fuel drums": "Destrua os tambores de combustível", "Destroy the unstable core": "Destrua o núcleo instável", "Destroy the burning tank": "Destrua o tanque em chamas",
"Clear the rubble": "Remova os escombros", "Clear the jammed door": "Force a porta emperrada", "Clear the jammed cab door": "Force a porta da cabine", "Clear the clogged drain": "Desentupa o bueiro", "Clear the fallen tree": "Remova a árvore caída",
"Reach the stranded victims ": "Alcance as vítimas encurraladas",
'"Did you see how fast he took them down?"': '"Viu a rapidez com que ele derrubou todos?"', '"Everyone clapped when he landed."': '"Todo mundo aplaudiu quando ele pousou."',
'"I filmed it all. The whole street was shaking."': '"Eu filmei tudo. A rua inteira tremia."', '"I have never seen anyone fly that low over traffic."': '"Nunca vi ninguém voar tão baixo sobre o trânsito."',
'"My neighbour is alive because of that suit."': '"Meu vizinho está vivo por causa daquela armadura."', '"Thank goodness somebody got here."': '"Graças a Deus alguém chegou."',
'"That car is going to stay there for days."': '"Esse carro vai ficar aí por dias."', '"The bank will be closed all week, but nobody got hurt."': '"O banco vai ficar fechado a semana toda, mas ninguém se feriu."',
'"The fire department said it could have levelled the street."': '"Os bombeiros disseram que podia ter arrasado a rua."', '"The medics said they were minutes from losing them."': '"Os paramédicos disseram que faltavam minutos para perdê-los."',
'"The smoke is going to hang over the block all night."': '"A fumaça vai ficar sobre o quarteirão a noite toda."', '"They ran two reds before you caught them."': '"Eles furaram dois sinais antes de você pegá-los."', '"Those thugs had it coming."': '"Esses bandidos mereceram."',
"{0} backup is at the gate.": "O reforço {0} está no portão.", "Strength {0}% > {1}% · threat {2}": "Força {0}% > {1}% · ameaça {2}", "Take down {0}": "Derrube {0}", "Neutralize the {0} crew": "Neutralize o bando {0}",
"{0} WEAKENED": "{0} ENFRAQUECIDA", "{0} DISBANDED": "{0} DESARTICULADA", "Hideout of {0}.": "Esconderijo de {0}.",
};
// generated combinations: gang names x operations / venues / base descriptions
const GANG = { 'RUST VIPERS': ['VÍBORAS', 'Vipers', 'rust'], 'NEON SYNDICATE': ['SINDICATO', 'Syndicate', 'neon'], 'HARBOR KINGS': ['REIS', 'Kings', 'harbor'], 'LEDGER BROTHERS': ['LEDGER', 'Ledger', 'ledger'] };
const GNAME = { 'RUST VIPERS': 'VÍBORAS DA FERRUGEM', 'NEON SYNDICATE': 'SINDICATO NEON', 'HARBOR KINGS': 'REIS DO PORTO', 'LEDGER BROTHERS': 'IRMÃOS DO LIVRO-CAIXA' };
const OPS = { 'SHAKEDOWN': 'EXTORSÃO', 'STOLEN TECH EXCHANGE': 'TROCA DE TECNOLOGIA ROUBADA', 'CHOP SHOP': 'DESMANCHE' };
const OPDESC = {
  'Enforcers are collecting protection money from a shopkeeper.': 'Cobradores extorquem dinheiro de proteção de um lojista.',
  'A gang is trading stolen technology out of two cars. Wreck the goods and stop them leaving.': 'Uma gangue negocia tecnologia roubada a partir de dois carros. Destrua a mercadoria e impeça a fuga.',
  'Stolen cars are being stripped in a lot. Take the crew down and recover what you can.': 'Carros roubados são desmontados num terreno. Derrube o bando e recupere o que puder.',
};
const VEN = {
  'Armed men are emptying the vault of a bank. Hostages are on the floor.': 'Homens armados esvaziam o cofre de um banco. Reféns estão no chão.',
  'A crew is smashing the display cases of a jewellery store.': 'Um bando quebra as vitrines de uma joalheria.',
  'Thieves are loading prototype hardware out of a tech store.': 'Ladrões carregam hardware de protótipo de uma loja de tecnologia.',
  'An armed crew is hitting a corner store.': 'Um bando armado assalta uma loja de esquina.',
  'Armed men are loading a stolen shipment onto a truck at a depot.': 'Homens armados carregam uma remessa roubada num caminhão em um depósito.',
  'A cash-in-transit truck was blown open on the street.': 'Um carro-forte foi explodido no meio da rua.',
};
const BASES = { rust: ['FOUNDRY YARD', 'PÁTIO DA FUNDIÇÃO', 'Marla "Slag" Voss', 'cutting torches and salvaged rifles', 'maçaricos e rifles recuperados'], neon: ['SERVER LOFT', 'LOFT DE SERVIDORES', 'Dax Kuroda', 'jammers and drone swarms', 'bloqueadores e enxames de drones'],
  harbor: ['CONTAINER YARD', 'PÁTIO DE CONTÊINERES', 'Tobias Crane', 'smuggled shotguns and speedboats', 'escopetas contrabandeadas e lanchas'], ledger: ['THE GILDED CLUB', 'O CLUBE DOURADO', 'Ines Brandt', 'sidearms and muscle', 'pistolas e brutamontes'] };
const THREAT = { low: 'baixa', medium: 'média', high: 'alta' };
const GEN = {};
for (const [en, [pt, short]] of Object.entries(GANG)) {
  for (const [o, p] of Object.entries(OPS)) GEN[`${short.toUpperCase()}: ${o}`] = `${pt}: ${p}`;
  for (const [d, p] of Object.entries(OPDESC)) GEN[`${d} (${en})`] = `${p} (${GNAME[en]})`;
  for (const [d, p] of Object.entries(VEN)) GEN[`${d} (${en})`] = `${p} (${GNAME[en]})`;
  GEN[`Neutralize the ${short} crew`] = `Neutralize o bando ${pt}`;
  GEN[`${en} WEAKENED`] = `${GNAME[en]} ENFRAQUECIDA`; GEN[`${en} DISBANDED`] = `${GNAME[en]} DESARTICULADA`;
  GEN[`${en}`] = GNAME[en];
}
for (const [id, [b, bp, leader, gear, gearPt]] of Object.entries(BASES)) {
  const G = Object.keys(GANG).find((k) => GANG[k][2] === id);
  GEN[`${G}: ${b}`] = `${GNAME[G]}: ${bp}`;
  for (const [lv, lp] of Object.entries(THREAT)) GEN[`Hideout of ${leader}. ${G} use ${gear}. Threat: ${lv}.`] = `Esconderijo de ${leader}. ${GNAME[G]} usam ${gearPt}. Ameaça: ${lp}.`;
  GEN[`Take down ${leader}`] = `Derrube ${leader}`;
}
// P2 lote A/E: cargo on the bridge, park tree, storm winds
const P2 = {
"LOST CARGO ON THE BRIDGE": "CARGA PERDIDA NA PONTE", "A truck shed its load on a river bridge and the crates are sliding towards the edge. Secure the cargo, then get the stuck drivers out.": "Um caminhão derrubou a carga numa ponte sobre o rio e as caixas deslizam para a beirada. Segure a carga e depois tire os motoristas presos.",
"PARK TREE COLLAPSE": "ÁRVORE CAÍDA NO PARQUE", "A big tree fell across a service car in the park. Clear the trunk and carry the people out.": "Uma árvore enorme caiu sobre um carro de serviço no parque. Remova o tronco e leve as pessoas para fora.",
"FALLEN TRUNK": "TRONCO CAÍDO", "Clear the fallen trunk": "Remova o tronco caído", "Secure the loose cargo": "Segure a carga solta", "Let no crate fall into the river": "Não deixe nenhuma caixa cair no rio",
"CARGO LOST": "CARGA PERDIDA", "A crate fell into the river.": "Uma caixa caiu no rio.", "CARGO HANDLED": "CARGA CONTIDA", "Now free the drivers.": "Agora liberte os motoristas.",
"STORM WINDS": "VENTOS DE TEMPESTADE", "Violent gusts are dragging loose objects towards a street and rattling cars. Carry the objects to safety and move the cars out of the gust zone.": "Rajadas violentas arrastam objetos soltos em direção a uma rua e sacodem carros. Leve os objetos para um local seguro e tire os carros da zona de rajadas.",
"Carry the loose objects to the safe spot": "Leve os objetos soltos ao local seguro", "Move the cars out of the gust zone": "Tire os carros da zona de rajadas", "Let nothing slam into the street": "Não deixe nada atingir a rua", "Calm the scene within 80 s of engaging": "Controle a cena em até 80 s após engajar",
"IT HIT THE STREET": "ATINGIU A RUA", "A loose object slammed down.": "Um objeto solto despencou.", "A CAR WAS WRECKED": "UM CARRO FOI DESTRUÍDO", "The gusts flipped it.": "As rajadas o viraram.",
"VEHICLE CLEARED": "VEÍCULO RETIRADO", "It is out of the danger zone.": "Está fora da zona de perigo.", "SECURED": "ASSEGURADO", "It cannot fall now.": "Agora não pode cair.",
"VEHICLE LIFTED": "VEÍCULO ERGUIDO", "Carry it out of the red zone.": "Leve-o para fora da zona vermelha.", "GOT IT": "PEGUEI", "Take it to the marked area.": "Leve-o à área marcada.", "CIVILIAN CAR": "CARRO CIVIL",
};

// 17/12 mission families: accident (pileup), escort, ambush, intercept, skill, search
const SITE = { "PARKING LOT AMBUSH": "EMBOSCADA NO ESTACIONAMENTO", "WAREHOUSE STRONGHOLD": "REDUTO NO GALPÃO", "INDUSTRIAL YARD SHOWDOWN": "CONFRONTO NO PÁTIO INDUSTRIAL", "AVENUE ROADBLOCK": "BLOQUEIO NA AVENIDA" };
const SITE_D = { "An armed group is waiting among the cars of a parking lot.": "Um grupo armado espera entre os carros de um estacionamento.", "Mercenaries have taken over a warehouse yard.": "Mercenários tomaram o pátio de um galpão.", "A hardened crew is guarding an industrial yard.": "Um bando experiente guarda um pátio industrial.", "Gunmen have blocked an avenue and are shooting at anything that moves.": "Homens armados bloquearam uma avenida e atiram em tudo que se move." };
const GOAL_D = { "They will try to run for a vehicle.": "Eles vão tentar correr para um veículo.", "Shut down their equipment before it is used.": "Desligue o equipamento deles antes que seja usado.", "Take them all down.": "Derrube todos." };
const P3 = {
  "ROAD ACCIDENT": "ACIDENTE DE TRÂNSITO", "MULTI-VEHICLE CRASH": "ENGAVETAMENTO", "TRAPPED DRIVER": "MOTORISTA PRESO",
  "A pile-up has left several people injured and some trapped in their cars. Cut them free and carry each one to the ambulance bay before time runs out.": "Um engavetamento deixou várias pessoas feridas e algumas presas nos carros. Solte-as e leve cada uma à baia de ambulâncias antes que o tempo acabe.",
  "A driver is pinned in a crashed car with fuel leaking. Cut the door open and carry them to the ambulance bay.": "Um motorista está preso em um carro batido com vazamento de combustível. Abra a porta e leve-o à baia de ambulâncias.",
  "Cut the trapped people free (hover next to them)": "Solte as pessoas presas (paire ao lado delas)", "DOOR OPEN": "PORTA ABERTA", "Carry them to the ambulance bay.": "Leve-as à baia de ambulâncias.", "TOO LATE": "TARDE DEMAIS", "The emergency window closed.": "A janela de emergência se fechou.",
  "Finish within {0} s of engaging": "Termine em até {0} s após engajar",
  "ESCORT MISSION": "MISSÃO DE ESCOLTA", "ESCORT THE AMBULANCE": "ESCOLTE A AMBULÂNCIA", "PROTECT THE CIVILIAN CONVOY": "PROTEJA O COMBOIO CIVIL", "DEFEND THE STORE": "DEFENDA A LOJA", "DEFEND THE RELAY STATION": "DEFENDA A ESTAÇÃO RETRANSMISSORA",
  "An ambulance with a critical patient has to reach the hospital and armed crews are waiting along the road. Stay with it and clear the way.": "Uma ambulância com um paciente grave precisa chegar ao hospital e bandos armados esperam no caminho. Fique com ela e abra a passagem.",
  "Evacuating civilians are driving through hostile blocks. Escort the cars to the checkpoint and take out the ambushes.": "Civis em evacuação atravessam quarteirões hostis. Escolte os carros até o ponto de controle e desfaça as emboscadas.",
  "Raiders are heading for a store to loot it. Stop every wave before they get inside the marked area.": "Saqueadores seguem para uma loja. Pare cada onda antes que entrem na área marcada.",
  "A technology relay is under assault by armed mercenaries and drones. Keep them out of the compound.": "Uma estação de tecnologia está sob ataque de mercenários armados e drones. Mantenha-os fora do complexo.",
  "Escort the ambulance to the hospital": "Escolte a ambulância até o hospital", "Escort the convoy to the checkpoint": "Escolte o comboio até o ponto de controle", "Keep the vehicle alive": "Mantenha o veículo inteiro", "Take out the ambush crews": "Elimine os bandos da emboscada",
  "Stop the raiders reaching the store": "Impeça os saqueadores de chegar à loja", "Keep the attackers out of the compound": "Mantenha os atacantes fora do complexo", "{0}/{1} got through": "{0}/{1} passaram", "Beat every wave": "Vença todas as ondas", "Let nobody through": "Não deixe ninguém passar",
  "ESCORT WAITING": "ESCOLTA AGUARDANDO", "Catch up with the vehicle.": "Alcance o veículo.", "MOVE OUT": "EM MARCHA", "Stay close to the vehicle.": "Fique perto do veículo.", "AMBUSH AHEAD": "EMBOSCADA À FRENTE", "Armed crew on the road.": "Bando armado na pista.", "WAVE {0}": "ONDA {0}", "Raiders are closing in.": "Saqueadores se aproximam.", "RAIDER GOT THROUGH": "UM SAQUEADOR PASSOU",
  "AMBULANCE": "AMBULÂNCIA", "CIVILIAN CAR": "CARRO CIVIL", "ASSAULT DRONE": "DRONE DE ASSALTO", "AMBUSH": "EMBOSCADA",
  "THE VEHICLE WAS DESTROYED": "O VEÍCULO FOI DESTRUÍDO", "TOO SLOW": "MUITO LENTO", "OVERRUN": "INVADIDO", "HELD": "SEGURADO", "FLAWLESS": "IMPECÁVEL", "DELIVERED": "ENTREGUE", "DAMAGED": "DANIFICADO", "SAVED": "SALVOS", "PARTIAL": "PARCIAL",
  "ARMED AMBUSH": "EMBOSCADA ARMADA", "Defeat everyone": "Derrote todos", "Do not let them reach the getaway vehicle": "Não deixe que alcancem o veículo de fuga", "Shut down the equipment": "Desligue o equipamento",
  "THEY ARE RUNNING": "ELES ESTÃO FUGINDO", "Cut them off before the vehicle!": "Corte o caminho antes do veículo!", "ONE GOT AWAY": "UM ESCAPOU", "{0}/{1} allowed": "{0}/{1} permitidos", "EQUIPMENT DISABLED": "EQUIPAMENTO DESLIGADO", "{0}/{1} down · {2} away": "{0}/{1} caídos · {2} fugiram", "{0}/{1} down": "{0}/{1} caídos",
  "THEY GOT AWAY": "ELES ESCAPARAM", "CLEARED": "LIMPO", "DISABLED": "DESLIGADO",
  "INTERCEPT": "INTERCEPTAÇÃO", "STOP THE STOLEN CAR": "PARE O CARRO ROUBADO", "CUT OFF THE GETAWAY": "BARRE A FUGA", "PROTECT THE CHASED CIVILIAN": "PROTEJA O CIVIL PERSEGUIDO",
  "A stolen car is heading for a chop shop. Stop it before it reaches the marked drop-off.": "Um carro roubado segue para um desmanche. Pare-o antes que chegue ao ponto de entrega marcado.",
  "A crew car with a gunner is making for the district line. Stop it before it gets there.": "Um carro de bando com atirador corre para o limite do distrito. Pare-o antes que chegue.",
  "A civilian is being run down by two pursuit cars. Disable the chasers before they wreck the car.": "Um civil está sendo perseguido por dois carros. Desative os perseguidores antes que destruam o carro.",
  "Disable both pursuit cars": "Desative os dois carros de perseguição", "Keep the civilian car alive": "Mantenha o carro do civil inteiro", "Stop the car before the drop-off (cripple it or block the road)": "Pare o carro antes do ponto de entrega (danifique-o ou bloqueie a rua)", "Bring it down without destroying it": "Pare-o sem destruí-lo",
  "STOLEN CAR": "CARRO ROUBADO", "GETAWAY CAR": "CARRO DE FUGA", "CIVILIAN": "CIVIL", "PURSUIT CAR": "CARRO DE PERSEGUIÇÃO", "THE CAR IS MOVING": "O CARRO ESTÁ EM MOVIMENTO", "Red ring: the drop-off. Get there first.": "Anel vermelho: o ponto de entrega. Chegue primeiro.", "THEY ARE CHASING HER": "ELES ESTÃO PERSEGUINDO O CIVIL", "Take the pursuit cars out.": "Tire os carros de perseguição de ação.",
  "THE CIVILIAN CAR WAS WRECKED": "O CARRO DO CIVIL FOI DESTRUÍDO", "IT REACHED THE DROP-OFF": "ELE CHEGOU AO PONTO DE ENTREGA", "CHASERS DOWN": "PERSEGUIDORES ABATIDOS", "SAFE": "A SALVO", "WRECKED": "DESTRUÍDO", "BLOCKED": "BLOQUEADO",
  "SKILL CHALLENGE": "DESAFIO DE HABILIDADE", "PRECISION LANDING": "POUSO DE PRECISÃO", "SECRET PERCH": "POLEIRO SECRETO", "LOW-ALTITUDE COURSE": "PERCURSO DE BAIXA ALTITUDE", "FRAGILE CARGO": "CARGA FRÁGIL", "TIME TRIAL": "CONTRARRELÓGIO",
  "Touch down in the middle of the rooftop pad. Slow and centred earns the best score.": "Pouse no meio da plataforma do telhado. Devagar e centralizado rende a melhor nota.",
  "A hidden ledge above the skyline was reported. Reach the highest point marked and land on it.": "Foi relatada uma plataforma escondida acima do horizonte. Alcance o ponto mais alto marcado e pouse nele.",
  "Thread a course of checkpoints over the avenues, staying below 25 m, before time runs out.": "Passe por uma sequência de pontos sobre as avenidas, abaixo de 25 m, antes que o tempo acabe.",
  "Carry a fragile crate to the drop-off. Sudden accelerations and hits crack it.": "Leve uma caixa frágil até o ponto de entrega. Acelerações bruscas e impactos a danificam.",
  "Get to the marked point across the city before the clock runs out.": "Chegue ao ponto marcado do outro lado da cidade antes que o tempo acabe.",
  "Land on the marked rooftop pad": "Pouse na plataforma marcada do telhado", "Score 80+ on the landing": "Faça 80+ de nota no pouso", "Land on the high perch": "Pouse no poleiro alto", "Pass every checkpoint": "Passe por todos os pontos", "Never rise above 25 m from the ground": "Nunca suba além de 25 m do chão", "Never rise above 25 m from the ground (broken)": "Nunca suba além de 25 m do chão (falhou)",
  "Pick up the crate and deliver it to the ring": "Pegue a caixa e entregue no anel", "Deliver it above 70% condition": "Entregue com mais de 70% de integridade", "Reach the marked point in time": "Chegue ao ponto marcado a tempo",
  "OFF THE PAD": "FORA DA PLATAFORMA", "{0} m from the centre. Lift off and try again.": "{0} m do centro. Decole e tente de novo.", "LANDING SCORE {0}": "NOTA DO POUSO {0}", "PERCH REACHED": "POLEIRO ALCANÇADO", "Nobody expected anyone up here.": "Ninguém esperava alguém aqui em cima.", "{0} m off centre at {1} m/s": "{0} m fora do centro a {1} m/s",
  "THE CARGO WAS DESTROYED": "A CARGA FOI DESTRUÍDA", "TIME RAN OUT": "O TEMPO ACABOU", "PERFECT": "PERFEITO", "LANDED": "POUSOU", "REACHED": "ALCANÇADO", "FLOWN": "PERCORRIDO", "CLEAN": "LIMPO", "INTACT": "INTACTA", "CRACKED": "RACHADA", "ON TIME": "NO PRAZO",
  "SEARCH OPERATION": "OPERAÇÃO DE BUSCA", "FIND THE SUSPECT VEHICLE": "ENCONTRE O VEÍCULO SUSPEITO", "FIND THE HIDDEN CRIMINAL": "ENCONTRE O CRIMINOSO ESCONDIDO", "FIND THE STOLEN GOODS": "ENCONTRE OS OBJETOS ROUBADOS", "FIND THE MISSING PERSON": "ENCONTRE A PESSOA DESAPARECIDA",
  "A vehicle used in a robbery was last seen somewhere inside the marked area. Follow the clues to find it.": "Um veículo usado em um assalto foi visto por último em algum ponto da área marcada. Siga as pistas para encontrá-lo.",
  "A wanted criminal went to ground inside the marked area. Follow the clues and corner him.": "Um criminoso procurado se escondeu na área marcada. Siga as pistas e encurrale-o.",
  "Stolen equipment is stashed somewhere inside the marked area. Follow the clues and recover it.": "Equipamento roubado está escondido em algum ponto da área marcada. Siga as pistas e recupere-o.",
  "Someone vanished inside the marked area. Follow the clues and bring them back safely.": "Alguém desapareceu na área marcada. Siga as pistas e traga a pessoa de volta a salvo.",
  "Scan the clues to shrink the search area": "Examine as pistas para reduzir a área de busca", "Free the missing person and carry them to the ambulance bay": "Liberte a pessoa desaparecida e leve-a à baia de ambulâncias", "Secure the stolen goods": "Recupere os objetos roubados", "Defeat the guards at the vehicle": "Derrote os guardas no veículo", "Take down the criminal and his guards": "Derrube o criminoso e seus guardas", "Finish within 180 s of engaging": "Termine em até 180 s após engajar",
  "WITNESS TALKED": "TESTEMUNHA FALOU", "CLUE FOUND": "PISTA ENCONTRADA", "The target is pinned down.": "O alvo foi localizado.", "The search area just got smaller.": "A área de busca ficou menor.", "CRATE SECURED": "CAIXA RECUPERADA", "SUSPECT VEHICLE": "VEÍCULO SUSPEITO",
  "Target located, sir. Marking it now.": "Alvo localizado, senhor. Marcando agora.", "THE TRAIL WENT COLD": "A PISTA ESFRIOU", "{0} left": "{0} restantes", "{0} captors left": "{0} sequestradores restantes", "carry them out": "tire-os de lá", "VEHICLE FOUND": "VEÍCULO ENCONTRADO", "CORNERED": "ENCURRALADO", "RECOVERED": "RECUPERADO", "RESCUED": "RESGATADO",
  "PATIENT ADMITTED": "PACIENTE ADMITIDO", "{0} has the patient.": "{0} recebeu o paciente.", "LAND IN THE AMBULANCE BAY": "POUSE NA BAIA DE AMBULÂNCIAS", "Come in low and slow, inside the green ring.": "Chegue baixo e devagar, dentro do anel verde.", "Carry every victim to the hospital ambulance bay": "Leve cada vítima à baia de ambulâncias do hospital", "Take them to the ambulance bay at {0}.": "Leve-os à baia de ambulâncias de {0}.",
};
for (const a in SITE) { P3[a] = SITE[a]; for (const d in SITE_D) for (const g in GOAL_D) P3[d + ' ' + g] = SITE_D[d] + ' ' + GOAL_D[g]; }
Object.assign(P3, SITE_D);
export default { ...P3, ...BASE, ...GEN, ...P2 };
