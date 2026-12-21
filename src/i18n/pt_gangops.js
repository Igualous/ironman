// P2 lotes B/C/D/G: footbridge escapes, gang arms/depot/facility operations, ignored-operation consequences. Key = English text, value = pt-BR.
const GANG = { 'RUST VIPERS': ['VÍBORAS DA FERRUGEM', 'Vipers', 'POWER SUBSTATION', 'SUBESTAÇÃO DE ENERGIA'], 'NEON SYNDICATE': ['SINDICATO NEON', 'Syndicate', 'DATA RELAY STATION', 'ESTAÇÃO DE RETRANSMISSÃO DE DADOS'], 'HARBOR KINGS': ['REIS DO PORTO', 'Kings', 'CUSTOMS ANNEX', 'ANEXO DA ALFÂNDEGA'], 'LEDGER BROTHERS': ['IRMÃOS DO LIVRO-CAIXA', 'Ledger', 'CREDIT UNION BRANCH', 'AGÊNCIA DA COOPERATIVA DE CRÉDITO'] };
const OPS = { 'ARMS TRANSFER': 'TRANSFERÊNCIA DE ARMAS', 'HIDDEN DEPOT': 'DEPÓSITO CLANDESTINO', 'FACILITY ASSAULT': 'ASSALTO A INSTALAÇÃO' };
const DESC = {
  'A gang truck is being loaded with weapons. Take the crew and the crates before it rolls out.': 'Um caminhão da gangue está sendo carregado com armas. Derrube o bando e as caixas antes que ele parta.',
  'A guarded shed hides a gang stockpile. Destroy the stock or confiscate it.': 'Um galpão vigiado esconde o estoque de uma gangue. Destrua ou confisque a mercadoria.',
  'A gang is storming an installation. Drive them off before it is overrun.': 'Uma gangue invade uma instalação. Expulse-os antes que ela seja dominada.',
};
const GEN = {};
for (const [en, [pt, short, fac, facPt]] of Object.entries(GANG)) {
  for (const [o, p] of Object.entries(OPS)) GEN[`${short.toUpperCase()}: ${o}`] = `${pt.split(' ')[0]}: ${p}`;
  for (const [d, p] of Object.entries(DESC)) GEN[`${d} (${en})`] = `${p} (${pt})`;
  GEN[`A gang is storming an installation. Drive them off before it is overrun. (${en}) ${fac}.`] = `Uma gangue invade uma instalação. Expulse-os antes que ela seja dominada. (${pt}) ${facPt}.`;
  GEN[`Keep the ${fac.toLowerCase()} standing`] = `Mantenha ${facPt.toLowerCase()} de pé`;
  GEN[`${en} EMBOLDENED`] = `${pt} ENCORAJADA`;
}
export default {
  ...GEN,
  'The wind is picking up fast and loose objects are sliding towards a street. I need hands out there.': 'O vento aumenta rápido e objetos soltos deslizam em direção a uma rua. Preciso de ajuda lá.',
  'GANG ARMS SHIPMENT': 'CARGA DE ARMAS DA GANGUE', 'A gang truck loaded with weapons is running for its hideout. Cripple it before it gets there.': 'Um caminhão da gangue carregado de armas corre para o esconderijo. Imobilize-o antes que chegue.',
  'GANG TRUCK': 'CAMINHÃO DA GANGUE', 'WEAPONS CRATE': 'CAIXA DE ARMAS', 'GANG STOCK': 'ESTOQUE DA GANGUE',
  'Destroy the weapons crates': 'Destrua as caixas de armas', 'Do not let the truck leave': 'Não deixe o caminhão partir', 'THE TRUCK IS PULLING OUT': 'O CAMINHÃO ESTÁ PARTINDO', 'Chase it down.': 'Persiga-o.',
  'Destroy or confiscate the stock': 'Destrua ou confisque o estoque', 'Confiscate at least one crate intact': 'Confisque ao menos uma caixa intacta', 'STOCK CONFISCATED': 'ESTOQUE CONFISCADO', '{0} crate(s) secured': '{0} caixa(s) apreendida(s)',
  'Finish with it above 60% integrity': 'Termine com ela acima de 60% de integridade', 'facility overrun': 'INSTALAÇÃO DOMINADA', 'FACILITY OVERRUN': 'INSTALAÇÃO DOMINADA',
  'SUSPECT RUNNING FOR THE BRIDGE': 'SUSPEITO CORRE PARA A PASSARELA', 'Cut him off.': 'Corte o caminho dele.',
  'suspect escaped': 'suspeito escapou', 'unanswered operation': 'operação sem resposta', 'the crew got away with it': 'o bando escapou impune', 'part of the crew got away': 'parte do bando escapou',
  'arms transfer completed': 'transferência de armas concluída', 'hidden depot completed': 'depósito clandestino concluído', 'facility assault completed': 'assalto à instalação concluído', 'shakedown completed': 'extorsão concluída', 'chop shop completed': 'desmanche concluído', 'stolen tech exchange completed': 'troca de tecnologia concluída',
  '{0} went unanswered': '{0} ficou sem resposta', 'bank robbery went unanswered': 'assalto ao banco ficou sem resposta', 'jewellery heist went unanswered': 'roubo à joalheria ficou sem resposta', 'tech store raid went unanswered': 'saque à loja de tecnologia ficou sem resposta', 'storefront holdup went unanswered': 'assalto à loja ficou sem resposta', 'warehouse theft went unanswered': 'roubo ao galpão ficou sem resposta', 'armored truck heist went unanswered': 'assalto ao carro-forte ficou sem resposta',
  '{0} · strength {1}% > {2}%': '{0} · força {1}% > {2}%',
  '"Nobody came. They just took what they wanted and left."': '"Ninguém veio. Eles pegaram o que queriam e foram embora."', '"The block is still shaking. Where was the hero?"': '"O quarteirão ainda treme. Cadê o herói?"',
  '"The shop owner says he is not reopening."': '"O dono da loja diz que não vai reabrir."', '"Those people are bolder now. Everybody saw it."': '"Aquela gente está mais ousada agora. Todo mundo viu."',
};
