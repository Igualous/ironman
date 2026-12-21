// JARVIS feed lines (Free Roam) that had no Portuguese entry: they are spoken
// too (src/jarvisVoice.js), so a missing one was read aloud in English.
// Lines built from fixed names (faction, gang, weather) are listed whole.
export default {
  // boot / suit / tower (src/main.js)
  'All systems online. Welcome back, sir.': 'Todos os sistemas online. Bem-vindo de volta, senhor.',
  'Press L when you are ready for a mission.': 'Pressione L quando estiver pronto para uma missão.',
  'Suit rebooted. Try to keep this one intact, sir.': 'Armadura reiniciada. Tente mantê-la inteira desta vez, senhor.',
  'Faceplate stays sealed in flight, sir.': 'A máscara permanece selada em voo, senhor.',
  "You're already wearing the {0}, sir.": 'O senhor já está usando a {0}.',
  'Preparing the {0}.': 'Preparando a {0}.',
  '{0} online. All systems nominal.': '{0} online. Todos os sistemas normais.',
  '{0} armor engaged.': 'Armadura {0} acionada.',
  '{0} is locked. {1}.': '{0} está bloqueada. {1}.',
  'Local time {0}.': 'Hora local: {0}.',
  'Weather systems: clear.': 'Sistemas meteorológicos: céu limpo.',
  'Weather systems: overcast.': 'Sistemas meteorológicos: nublado.',
  'Weather systems: rain.': 'Sistemas meteorológicos: chuva.',
  'Weather systems: thunderstorm.': 'Sistemas meteorológicos: tempestade.',
  'Weather systems: fog.': 'Sistemas meteorológicos: neblina.',

  // big events (src/world/events/large.js, giant.js)
  'Sir, the river is swelling to the {0}. Something colossal is rising, in {1} seconds.': 'Senhor, o rio está subindo a {0}. Algo colossal está emergindo, em {1} segundos.',
  'It is tearing out of the yard, sir. Thirty-five meters of armor. Shoot the amber markers, that is where it breaks.': 'Está saindo do pátio, senhor. Trinta e cinco metros de blindagem. Atire nos marcadores âmbar, é ali que ela cede.',

  // paramilitary operation (src/world/events/types/paramilitary.js)
  'MERIDIAN CONTRACT GROUP has seized a district: convoys, fortified bases, gunships and a commander in exo-armor. Break the occupation.': 'O Grupo Contratado Meridian tomou um distrito: comboios, bases fortificadas, helicópteros de ataque e um comandante em exoarmadura. Acabe com a ocupação.',
  'MCG convoys are rolling into the district on two routes, sir. Disable the lead trucks before they reach the command post.': 'Comboios do MCG estão entrando no distrito por duas rotas, senhor. Desative os caminhões da frente antes que cheguem ao posto de comando.',
  'Lead transport is crippled. The convoy is dead in the road.': 'O transporte da frente foi inutilizado. O comboio está parado na estrada.',
  'Convoys are dealt with. Two fortified bases are holding the district: AA launchers, turrets, a sniper on a roof. Stay low near the launchers.': 'Comboios neutralizados. Duas bases fortificadas controlam o distrito: lançadores antiaéreos, torretas e um atirador num telhado. Voe baixo perto dos lançadores.',
  'One base is ours, sir.': 'Uma base é nossa, senhor.',
  'Both bases are ours, so MCG is scrambling gunships and drones over the post. Keep moving, and watch for the red laser from the rooftops.': 'As duas bases são nossas, então o MCG está enviando helicópteros e drones sobre o posto. Continue em movimento e cuidado com o laser vermelho nos telhados.',
  'Air cover is gone. COMMANDER RANE is at the command post in exo-armor, sir. Break his shield, then keep moving.': 'A cobertura aérea acabou. O Comandante Rane está no posto de comando em exoarmadura, senhor. Quebre o escudo dele e continue em movimento.',
  'His shield generator is gone, sir. He is angry and he is coming for you.': 'O gerador de escudo dele foi destruído, senhor. Ele está furioso e vindo atrás do senhor.',
  'Rane is calling everything he has left, sir.': 'Rane está convocando tudo o que lhe resta, senhor.',
  'COMMANDER RANE slipped away by air, sir. The occupation is broken, but he will regroup.': 'O Comandante Rane escapou pelo ar, senhor. A ocupação foi desfeita, mas ele vai se reagrupar.',
  'COMMANDER RANE is down and the occupation has collapsed, sir. I am filing the operation files.': 'O Comandante Rane foi derrubado e a ocupação desmoronou, senhor. Estou arquivando os registros da operação.',
  'MCG holds the district, sir. Fall back and regroup.': 'O MCG domina o distrito, senhor. Recue e reagrupe.',

  // blackout (src/world/events/types/blackout.js)
  'The Syndicate is inside the grid, sir. Three substations are dark and my sensors are noisy over there. Clear the guards, then hold the line at each device.': 'O Sindicato está dentro da rede elétrica, senhor. Três subestações estão apagadas e meus sensores têm interferência por lá. Elimine os guardas e depois defenda cada dispositivo.',

  // dispatch calls (src/world/events/calls.js)
  '{0} marked {1} for you.': '{0} marcou {1} para o senhor.',
  'A vehicle is running from officers across the grid. I can track it for you.': 'Um veículo está fugindo da polícia pela cidade. Posso rastreá-lo para o senhor.',
  'Patrol units spotted a known gang operation. They are armed and dug in.': 'Patrulhas avistaram uma operação de gangue conhecida. Estão armados e entrincheirados.',
  'We finally located a hideout. If you go in, expect an alarm and backup.': 'Finalmente localizamos um esconderijo. Se entrar, espere alarme e reforços.',
  'A structure is leaning over a street. I am clearing traffic, but nobody can hold it.': 'Uma estrutura está tombando sobre uma rua. Estou liberando o trânsito, mas ninguém consegue segurá-la.',
  'People are trapped and rescue crews cannot get to them. Can you reach them?': 'Há pessoas presas e as equipes de resgate não conseguem chegar até elas. O senhor consegue alcançá-las?',
  'An industrial fire is spreading and workers are still inside. Please hurry.': 'Um incêndio industrial está se espalhando e ainda há trabalhadores lá dentro. Por favor, depressa.',
};
