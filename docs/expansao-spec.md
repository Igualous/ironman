# EXPANSÃO DO FREE ROAM — INTERAÇÃO AMBIENTAL, MUNDO SUBAQUÁTICO, INTERIORES E PROPRIEDADES STARK

## OBJETIVO GERAL

Transformar o Free Roam em um mundo aberto muito mais interativo, imersivo e explorável.

O objetivo é permitir que o jogador interaja fisicamente com o ambiente, manipule objetos, levante veículos e pessoas, repare estruturas utilizando os raios da armadura, explore regiões subaquáticas completas, entre em edifícios comerciais e explore propriedades com interiores detalhados e funcionais.

A expansão deve contemplar:

1. Sistema de interação física com objetos, veículos e pessoas.
2. Sistema de reparação e reconstrução utilizando os raios da armadura.
3. Mundo subaquático completo, com exploração e missões.
4. Entrada em edifícios e interiores funcionais.
5. Construção detalhada e funcional da Mansão Stark.
6. Expansão e decoração funcional da Torre Stark.
7. Novas atividades e interações ambientais espalhadas pelo mapa.

**DIRETRIZ FUNDAMENTAL:** antes de implementar, analise profundamente a arquitetura atual, a engine, os sistemas de física, colisões, água, personagens, armaduras, armas, edifícios, interiores e missões. Identifique o que já existe e reutilize os sistemas existentes.

Não reescreva a engine, não substitua sistemas funcionais e não crie implementações duplicadas. A expansão deve integrar-se naturalmente ao projeto.

---

# 1. SISTEMA DE INTERAÇÃO FÍSICA COM O AMBIENTE

Implemente um sistema que permita ao jogador utilizar a força da armadura para manipular elementos do cenário.

A interação deve funcionar tanto no chão quanto durante o voo, respeitando as características físicas e os limites de cada armadura.

## 1.1 Levantar, carregar e arremessar veículos

O jogador deve conseguir aproximar-se de veículos e levantá-los utilizando as mãos da armadura.

Implemente:

- Levantar carros compactos, sedãs, SUVs, picapes e veículos maiores.
- Segurar veículos acima da cabeça, à frente do corpo ou lateralmente.
- Carregar veículos enquanto caminha.
- Arremessar veículos em diferentes direções.
- Soltar veículos de maneira controlada.
- Colocar veículos no chão sem necessariamente destruí-los.
- Levantar veículos durante o voo, caso a armadura possua força suficiente.
- Arremessar objetos contra inimigos e estruturas destrutíveis.

**Animações:**

A interação deve possuir animações biomecânicas convincentes:
- Aproximação das mãos.
- Flexão dos braços e pernas.
- Agachamento para pegar objetos pesados.
- Movimento de levantamento.
- Ajuste da postura conforme o peso.
- Braços sustentando o objeto.
- Animação de arremesso com transferência de peso.

O veículo não deve simplesmente flutuar em frente ao personagem. Deve permanecer visualmente apoiado pelas mãos da armadura, acompanhando os movimentos de maneira coerente.

## 1.2 Levantar e transportar pessoas

Permita interações com civis e personagens que precisam de resgate.

Exemplos:
- Levantar uma pessoa caída.
- Carregar uma pessoa nos braços.
- Retirar vítimas de veículos acidentados.
- Resgatar pessoas presas em locais de difícil acesso.
- Transportar pessoas até hospitais ou áreas seguras.
- Retirar pessoas de estruturas parcialmente destruídas.

Crie animações específicas para pegar, carregar e colocar a pessoa no chão.

Os civis devem reagir de maneira natural, demonstrando medo, surpresa, alívio e gratidão.

**IMPORTANTE:** o sistema deve diferenciar pessoas conscientes, feridas, inconscientes e personagens que não podem ser carregados. Não permita que o jogador agarre indiscriminadamente qualquer NPC em qualquer situação.

## 1.3 Sistema de peso e força por armadura

Cada armadura deve possuir limites diferentes de força.

Exemplo conceitual:

- Armaduras leves: objetos pequenos e veículos leves.
- Armaduras intermediárias: carros comuns e estruturas de tamanho moderado.
- Armaduras pesadas: caminhões e objetos muito pesados.
- Hulkbuster: veículos extremamente pesados, grandes estruturas e objetos de grande porte.

O peso deve afetar:
- Velocidade de movimentação.
- Aceleração.
- Capacidade de voo.
- Estabilidade.
- Animações.
- Consumo de energia, se houver sistema compatível.

Não permita que o jogador levante qualquer objeto independentemente da armadura.

## 1.4 Interação com objetos urbanos

Permita manipular elementos menores do ambiente:

- Postes.
- Placas de trânsito.
- Bancos.
- Lixeiras.
- Caixas.
- Contêineres.
- Barreiras.
- Pequenas estruturas metálicas.
- Equipamentos de construção.
- Objetos de estabelecimentos.

Os objetos devem possuir propriedades físicas coerentes, podendo ser carregados, empurrados, derrubados ou arremessados conforme seu peso.

Evite transformar todos os objetos em itens destrutíveis. Alguns devem ser estáticos ou possuir resistência elevada.

---

# 2. SISTEMA DE REPARAÇÃO E RECONSTRUÇÃO COM RAIOS LASER

Esta é uma das principais funcionalidades da expansão.

Transforme os disparos de energia da armadura em ferramentas capazes de reparar, soldar, reconstruir e restaurar determinados elementos do ambiente.

O jogador deve conseguir utilizar os raios das mãos de maneira diferente do combate convencional.

## 2.1 Modo de reparação

Crie um modo de reparação ativado por um comando específico.

Quando ativado:
- A interface identifica objetos danificados que podem ser reparados.
- O jogador pode mirar em uma estrutura ou objeto.
- Ao manter o disparo, a armadura emite um feixe concentrado de energia.
- O objeto começa a apresentar sinais visuais de reparação.
- Partes danificadas são restauradas progressivamente.

Exemplos:

**Veículos:**
- Restaurar carrocerias.
- Reparar portas.
- Recuperar vidros.
- Consertar componentes externos.
- Recuperar veículos parcialmente danificados.

**Estruturas:**
- Reparar partes de fachadas.
- Reconstruir elementos metálicos.
- Restaurar grades e suportes.
- Reparar pontes e estruturas urbanas.
- Recuperar instalações danificadas.

**Instalações elétricas:**
- Consertar cabos.
- Restaurar conexões.
- Reparar transformadores.
- Recuperar painéis elétricos.
- Reativar sistemas de iluminação.

## 2.2 Animação de soldagem e reconstrução

Não faça a reparação ocorrer apenas por meio de uma barra de progresso.

Crie efeitos visuais convincentes:
- Feixe de energia concentrado.
- Partículas luminosas.
- Pequenos arcos elétricos.
- Aquecimento localizado do metal.
- Brilho na região reparada.
- Peças retornando gradualmente à posição original.
- Animação de soldagem nas junções metálicas.

Quando possível, utilize a geometria existente do objeto e restaure suas partes danificadas.

O efeito deve lembrar uma ferramenta industrial de alta tecnologia integrada à armadura.

## 2.3 Reconstrução de estruturas

Implemente a possibilidade de reconstruir determinados elementos destruídos durante o Free Roam.

Exemplos:
- Reconstruir uma ponte danificada.
- Recuperar uma estrutura metálica.
- Restaurar uma fachada.
- Reconstruir uma instalação de energia.
- Reparar equipamentos públicos.

O processo pode exigir que o jogador encontre peças ou componentes próximos e utilize os raios para unir as partes.

Não é necessário reconstruir proceduralmente qualquer edifício inteiro. Priorize estruturas e objetos preparados para esse sistema.

## 2.4 Interações elétricas e energização

Além de reparar, permita utilizar os raios para fornecer energia a determinados equipamentos.

Exemplos:
- Reativar geradores.
- Ligar painéis elétricos.
- Alimentar portas automáticas.
- Ativar elevadores.
- Energizar equipamentos de laboratório.
- Reativar sistemas de iluminação.
- Iniciar máquinas industriais.

Alguns equipamentos podem exigir uma sequência de conexões para funcionar.

---

# 3. SISTEMA DE ÁGUA E MUNDO SUBAQUÁTICO COMPLETO

Esta deve ser uma das maiores expansões do mundo aberto.

Não quero apenas um oceano decorativo com uma superfície de água. Crie um ambiente subaquático realmente explorável, com profundidade, vida marinha, relevo, estruturas e atividades.

O jogador deve conseguir voar até a água, mergulhar, explorar o fundo do oceano e retornar à superfície de maneira natural.

## 3.1 Entrada e movimentação na água

Implemente um sistema completo de transição entre:
- Voo sobre a água.
- Aproximação da superfície.
- Entrada na água.
- Mergulho.
- Natação subaquática.
- Subida à superfície.
- Saída da água e retomada do voo.

A transição deve ser fluida, sem teletransporte ou troca abrupta de animações.

A armadura deve apresentar comportamento próprio debaixo d'água:
- Propulsores adaptados ao ambiente.
- Movimentação tridimensional.
- Controle de profundidade.
- Aceleração e frenagem.
- Rotação e inclinação.
- Estabilização automática.
- Partículas e bolhas durante a movimentação.

A água deve oferecer resistência ao movimento, com diferenças de aceleração e velocidade em relação ao voo.

## 3.2 Mundo subaquático

Crie um ecossistema submarino com diferentes regiões e profundidades.

O cenário deve incluir:

**Relevo:**
- Montanhas submarinas.
- Rochedos.
- Encostas.
- Vales.
- Cavernas.
- Fendas profundas.
- Planícies arenosas.
- Pequenas ilhas de rochas.
- Áreas de vegetação marinha.

**Vida marinha:**
- Cardumes de peixes pequenos.
- Peixes maiores.
- Raias.
- Tartarugas marinhas.
- Tubarões.
- Polvos.
- Águas-vivas.
- Crustáceos.
- Outros animais marinhos.

Os animais devem possuir comportamentos próprios:
- Peixes nadando em cardumes.
- Animais fugindo quando o jogador se aproxima.
- Peixes circulando formações de corais.
- Tartarugas nadando lentamente.
- Raias deslizando próximo ao fundo.
- Tubarões patrulhando regiões mais profundas.

Não deixe os animais simplesmente imóveis ou nadando aleatoriamente. Implemente trajetórias orgânicas e comportamentos simples de ecossistema.

## 3.3 Corais e vegetação submarina

Crie recifes de corais visualmente detalhados.

Utilize:
- Corais de diferentes formatos e cores.
- Plantas marinhas.
- Algas.
- Anêmonas.
- Esponjas.
- Vegetação oscilando conforme as correntes.
- Pequenos animais entre os corais.

A distribuição deve variar de acordo com a profundidade e a geografia do ambiente.

Inclua áreas de águas claras e rasas, regiões de recifes e zonas profundas com menor iluminação.

## 3.4 Iluminação e efeitos visuais subaquáticos

A água deve transmitir a sensação de estar em um ambiente tridimensional.

Implemente:
- Raios de luz atravessando a superfície.
- Variação da iluminação conforme a profundidade.
- Partículas suspensas.
- Bolhas de ar.
- Névoa volumétrica subaquática.
- Ondulações e distorções visuais.
- Correntes marítimas.
- Mudanças de cor conforme a profundidade.
- Reflexos e refração da luz, quando compatíveis com a engine.

A câmera deve adaptar-se ao ambiente subaquático, sem comprometer a visibilidade.

Não exagere na névoa: o jogador precisa conseguir enxergar o relevo e os animais.

## 3.5 Exploração de naufrágios e estruturas submersas

Espalhe pontos de interesse pelo fundo do oceano:

- Navios naufragados.
- Aviões submersos.
- Contêineres.
- Estruturas de pesquisa.
- Instalações elétricas.
- Cabos submarinos.
- Equipamentos científicos.
- Bases abandonadas.
- Cavernas com objetos tecnológicos.

Esses lugares devem ser exploráveis e conter segredos, componentes, informações e possíveis atividades.

---

# 4. MISSÕES SUBAQUÁTICAS

Crie uma nova categoria de missões no Free Roam, com objetivos específicos para o ambiente submarino.

Uma referência conceitual é a situação em que o herói utiliza seus raios para reparar uma conexão elétrica submersa, como na sequência de reparação de um cabo no universo cinematográfico dos Vingadores.

Utilize essa ideia como inspiração para criar missões próprias, com mecânicas e situações originais.

## 4.1 Missão: Reconexão elétrica submarina

O jogador recebe um alerta de falha em uma instalação elétrica localizada no fundo do oceano.

Objetivos:
1. Receber as coordenadas do problema.
2. Voar até a região indicada.
3. Mergulhar e localizar a instalação.
4. Identificar o cabo danificado.
5. Aproximar-se e examinar a conexão.
6. Utilizar o raio de energia das mãos para soldar e reparar o cabo.
7. Restaurar a conexão elétrica.
8. Confirmar que o equipamento voltou a funcionar.

A missão deve apresentar:
- Cabo submarino com partes rompidas.
- Conectores metálicos.
- Faíscas e efeitos elétricos.
- Estrutura de manutenção.
- Animação de soldagem.
- Indicador visual de progresso.
- Confirmação do restabelecimento de energia.

## 4.2 Outras missões subaquáticas

Crie atividades adicionais:

**Resgate de mergulhadores**
- Mergulhadores desaparecidos.
- Equipamentos danificados.
- Pessoas presas em estruturas submersas.
- Transporte das vítimas até uma embarcação ou área segura.

**Reparo de instalações científicas**
- Laboratórios submarinos com falha de energia.
- Portas danificadas.
- Equipamentos que precisam ser reativados.

**Investigação de naufrágios**
- Encontrar caixas-pretas.
- Recuperar equipamentos.
- Investigar sinais de energia desconhecidos.

**Resgate de animais marinhos**
- Animais presos em redes ou estruturas.
- Remover obstáculos.
- Libertar os animais sem machucá-los.

**Desativação de equipamentos perigosos**
- Equipamentos industriais danificados.
- Sistemas elétricos instáveis.
- Máquinas que precisam ser desligadas ou reparadas.

**Exploração de regiões profundas**
- Encontrar instalações secretas.
- Descobrir estruturas antigas.
- Investigar sinais tecnológicos.
- Recuperar protótipos perdidos.

As missões devem ser distribuídas pelo mapa e não precisam ficar permanentemente ativas. Algumas podem aparecer como ocorrências aleatórias.

---

# 5. ENTRADA EM EDIFÍCIOS E INTERIORES FUNCIONAIS

Quero ampliar a exploração urbana permitindo que o jogador entre em edifícios selecionados da cidade.

A prioridade são estabelecimentos comerciais e locais que fazem parte da vida urbana.

## 5.1 Lojas e estabelecimentos

Crie interiores detalhados para:

- Lojas de roupas.
- Lojas de eletrônicos.
- Restaurantes.
- Cafeterias.
- Lanchonetes.
- Mercados.
- Lojas de conveniência.
- Bancos.
- Farmácias.
- Concessionárias.
- Oficinas mecânicas.

Cada estabelecimento deve possuir identidade visual própria.

Exemplos:

**Restaurantes:**
- Mesas e cadeiras.
- Balcão.
- Cozinha ou área de preparação.
- Funcionários.
- Clientes.
- Iluminação própria.

**Lojas de roupas:**
- Araras.
- Manequins.
- Provadores.
- Balcão de atendimento.
- Funcionários e clientes.

**Lojas de eletrônicos:**
- Prateleiras.
- Televisores.
- Computadores.
- Dispositivos tecnológicos.
- Balcões de demonstração.

**Mercados:**
- Corredores.
- Gôndolas.
- Carrinhos.
- Caixas.
- Funcionários e consumidores.

## 5.2 Interação com os interiores

Não quero interiores que sejam apenas cenários vazios.

Implemente interações simples:
- Abrir e fechar portas.
- Utilizar elevadores.
- Sentar em sofás e cadeiras.
- Interagir com balcões.
- Ligar e desligar televisores.
- Utilizar computadores quando apropriado.
- Abrir armários e gavetas selecionadas.
- Conversar com funcionários e NPCs.
- Observar produtos nas prateleiras.

Alguns objetos podem ser manipulados com a força da armadura, respeitando suas propriedades físicas.

## 5.3 Transição entre exterior e interior

A entrada nos edifícios deve ser natural.

Requisitos:
- Portas funcionais.
- Transições sem telas de carregamento sempre que a arquitetura permitir.
- Iluminação interna independente.
- NPCs próprios para cada estabelecimento.
- Colisões e navegação funcionais.
- Saída para a rua pelo mesmo acesso.

Caso seja necessário carregar interiores separadamente, faça isso de maneira discreta, com streaming e gerenciamento de memória.

Não tente tornar todos os edifícios acessíveis de uma vez. Priorize um conjunto de estabelecimentos com qualidade elevada e depois expanda o sistema.

---

# 6. CONSTRUÇÃO DA MANSÃO STARK

Crie uma propriedade residencial de alto padrão inspirada na Mansão Stark apresentada no universo cinematográfico do personagem.

A intenção é reproduzir cuidadosamente sua identidade arquitetônica e seus principais ambientes, respeitando as referências visuais dos filmes.

Não crie apenas uma fachada. Quero uma propriedade completa, explorável e com interiores detalhados.

## 6.1 Arquitetura externa

A mansão deve possuir:
- Arquitetura moderna e sofisticada.
- Grandes painéis de vidro.
- Integração com a paisagem.
- Terraços e varandas.
- Jardim.
- Área externa de lazer.
- Piscina, caso compatível com a referência arquitetônica.
- Acessos para veículos.
- Garagem.
- Área de pouso ou acesso aéreo, se fizer sentido na composição.

A construção deve transmitir a aparência de uma residência tecnológica e luxuosa, sem perder a sensação de uma casa habitada.

## 6.2 Sala principal

A sala principal é uma das áreas mais importantes.

Reproduza sua composição visual com atenção:
- Grandes janelas.
- Sofás sofisticados.
- Poltronas.
- Mesas de centro.
- Lareira, se presente na referência.
- Tapetes.
- Quadros.
- Objetos decorativos.
- Iluminação ambiente.
- Integração visual com os demais espaços.

Os móveis precisam possuir modelos 3D detalhados e posicionamento coerente.

Não utilize apenas objetos genéricos repetidos.

## 6.3 Garagem da mansão

Crie uma garagem detalhada, inspirada na estética tecnológica da propriedade.

Inclua:
- Vagas para veículos.
- Carros esportivos.
- Equipamentos de manutenção.
- Bancadas.
- Ferramentas.
- Armários.
- Iluminação industrial sofisticada.
- Portões funcionais.
- Acesso à área residencial.

A garagem deve permitir ao jogador explorar o ambiente e visualizar veículos.

Se houver compatibilidade com o sistema atual, permita guardar e selecionar veículos.

## 6.4 Outros ambientes

Adicione:
- Cozinha completa.
- Sala de jantar.
- Quartos.
- Banheiros.
- Escritório.
- Sala de leitura.
- Corredores.
- Escadas.
- Terraços.
- Área externa.

Cada ambiente deve possuir móveis, iluminação, materiais e decoração próprios.

Não deixe quartos ou salas como espaços vazios.

## 6.5 Interatividade da mansão

Permita:
- Sentar nos sofás.
- Assistir à televisão.
- Abrir portas.
- Acender e apagar luzes.
- Utilizar elevadores, se existentes.
- Interagir com computadores.
- Explorar a garagem.
- Acessar a área externa.
- Alternar entre iluminação diurna e noturna.

A mansão deve ser um local de descanso e exploração do jogador.

---

# 7. EXPANSÃO DA TORRE STARK

A Torre Stark já deve ser tratada como uma propriedade importante do jogo. Amplie seus interiores e transforme-a em um espaço muito mais completo, sofisticado e habitável.

Não quero apenas corredores, laboratórios e armaduras expostas.

A torre deve ter ambientes variados, com arquitetura moderna, móveis, iluminação e decoração.

## 7.1 Sala principal e área de convivência

Crie um grande ambiente de convivência com:
- Sofás amplos e confortáveis.
- Poltronas.
- Mesas de centro.
- Tapetes.
- Televisores grandes.
- Painéis de vidro com vista para a cidade.
- Quadros e objetos decorativos.
- Iluminação indireta.
- Plantas ornamentais.

A sala deve parecer um espaço realmente utilizado pelos personagens.

## 7.2 Mini bar

Adicione um mini bar sofisticado.

Elementos:
- Balcão.
- Bancos altos.
- Prateleiras iluminadas.
- Copos e utensílios.
- Pequena geladeira.
- Bancada.
- Iluminação decorativa.
- Vista panorâmica da cidade.

Permita que o jogador se aproxime e interaja com alguns elementos.

## 7.3 Outros ambientes da torre

Crie novos espaços:

**Sala de jantar**
- Mesa grande.
- Cadeiras.
- Louças.
- Iluminação pendente.
- Decoração sofisticada.

**Sala de entretenimento**
- Sofás.
- Televisores.
- Sistemas de som.
- Jogos e equipamentos eletrônicos.

**Sala de reuniões**
- Mesa ampla.
- Cadeiras.
- Telas holográficas.
- Painéis de informações.
- Equipamentos de videoconferência.

**Biblioteca**
- Estantes.
- Livros.
- Poltronas.
- Mesas de leitura.
- Iluminação aconchegante.

**Academia**
- Esteiras.
- Pesos.
- Equipamentos de musculação.
- Área de treinamento.

**Laboratório expandido**
- Bancadas.
- Equipamentos tecnológicos.
- Hologramas.
- Componentes de armaduras.
- Sistemas de diagnóstico.

**Área de descanso**
- Sofás.
- Poltronas.
- Iluminação suave.
- Grandes janelas.

**Terraço panorâmico**
- Área externa.
- Móveis de descanso.
- Vegetação.
- Vista da cidade.
- Local apropriado para pousos e decolagens.

## 7.4 Vida dentro da Torre Stark

Se o sistema de NPCs permitir, adicione personagens circulando pelos ambientes.

Exemplos:
- Funcionários.
- Equipe técnica.
- Cientistas.
- Agentes.
- Personagens aliados.

Eles devem possuir rotinas simples:
- Conversar.
- Trabalhar.
- Caminhar.
- Utilizar computadores.
- Circular entre ambientes.
- Reagir à chegada do jogador.

A torre não deve parecer abandonada.

---

# 8. SISTEMA DE INTERAÇÃO COM ÁGUA NA CIDADE

Além do mundo submarino, amplie as interações com rios, lagos, piscinas e outras áreas aquáticas.

Implemente:

- Ondas geradas pela aproximação e entrada do jogador.
- Ondulações causadas por objetos que caem na água.
- Respingo proporcional à velocidade de impacto.
- Esteira de água durante o voo em baixa altitude.
- Ondas provocadas por veículos e embarcações.
- Reflexos da armadura na superfície.
- Espuma e turbulência durante movimentações rápidas.
- Efeitos de água deslocada durante o pouso.
- Chuva interagindo com poças e superfícies.
- Pequenas embarcações navegando pelos rios e lagos, se existentes.

## 8.1 Interações especiais

Crie possibilidades adicionais:
- Resgatar pessoas que caíram na água.
- Retirar veículos parcialmente submersos.
- Levantar embarcações.
- Reparar barcos.
- Investigar objetos submersos.
- Encontrar componentes tecnológicos no fundo de lagos.
- Desativar equipamentos perigosos dentro da água.
- Auxiliar embarcações com problemas mecânicos.

## 8.2 Física e aparência da água

A água precisa reagir ao mundo de maneira coerente.

Utilize as tecnologias de água e física disponíveis na engine atual.

Priorize:
- Interação entre objetos e superfície.
- Ondas e respingos.
- Transparência variável.
- Profundidade visual.
- Reflexos.
- Colisões.
- Correntes subaquáticas.

Não implemente uma simulação física excessivamente cara se efeitos visuais e aproximações físicas forem suficientes.

---

# 9. NOVAS ATIVIDADES E EXPERIÊNCIAS NO FREE ROAM

Aproveite os novos sistemas para criar atividades que surgem naturalmente durante a exploração.

Exemplos:

- Encontrar um carro acidentado e retirá-lo da via.
- Reconstruir uma ponte danificada.
- Reparar um transformador que deixou um bairro sem energia.
- Resgatar pessoas de um edifício.
- Consertar uma instalação elétrica submarina.
- Explorar um naufrágio.
- Salvar animais marinhos.
- Entrar em estabelecimentos comerciais.
- Descobrir componentes tecnológicos escondidos.
- Recuperar equipamentos submersos.
- Testar a força de uma armadura levantando diferentes objetos.
- Reparar veículos de emergência.
- Investigar instalações abandonadas.

Essas atividades podem conceder:
- Pontos de experiência.
- Componentes tecnológicos.
- Recursos de pesquisa.
- Reputação positiva.
- Desbloqueios cosméticos.
- Melhorias de armadura.

Não transforme toda interação em uma missão obrigatória. Algumas devem ser livres e espontâneas.

---

# 10. QUALIDADE VISUAL, FÍSICA E DESEMPENHO

A expansão deve manter a qualidade visual e o desempenho do projeto.

Requisitos:

**Modelagem:**
- Móveis com geometria e proporções realistas.
- Interiores com identidade visual.
- Corais e animais com modelos variados.
- Objetos urbanos detalhados.
- Materiais PBR quando compatíveis.

**Animações:**
- Interação física coerente.
- Levantamento de objetos com postura correta.
- Pessoas carregadas com animações próprias.
- Animações de soldagem e reparação.
- Transições naturais entre voo, água e superfície.

**Otimização:**
- LOD para ambientes e objetos.
- Instancing para vegetação, corais e elementos repetidos.
- Culling de interiores não visíveis.
- Streaming de ambientes.
- Object Pooling para partículas e efeitos.
- IA simplificada para animais distantes.
- Limitação de simulações físicas simultâneas.
- Carregamento sob demanda de interiores.

Não carregue todos os interiores, animais e objetos do oceano simultaneamente.

Utilize gerenciamento inteligente de recursos conforme a posição do jogador.

---

# 11. ETAPAS DE IMPLEMENTAÇÃO

Implemente em etapas para reduzir riscos e facilitar os testes.

**Etapa 1 — Sistema de interação física**
- Levantar veículos.
- Carregar pessoas.
- Manipular objetos.
- Arremessar e soltar objetos.
- Peso e força por armadura.

**Etapa 2 — Reparação**
- Modo de reparação.
- Raios de soldagem.
- Reparação de veículos.
- Reconstrução de estruturas.
- Reativação de equipamentos elétricos.

**Etapa 3 — Sistema de água**
- Transição entre superfície e mergulho.
- Natação e movimentação subaquática.
- Física e efeitos visuais.
- Testes em rios, lagos e oceano.

**Etapa 4 — Mundo submarino**
- Relevo.
- Corais.
- Vegetação.
- Animais.
- Naufrágios.
- Instalações submersas.

**Etapa 5 — Missões subaquáticas**
- Reparação de cabos.
- Resgates.
- Exploração.
- Recuperação de equipamentos.
- Ocorrências aleatórias.

**Etapa 6 — Interiores comerciais**
- Sistema de entrada.
- Lojas.
- Restaurantes.
- Mercados.
- Bancos.
- NPCs e interações.

**Etapa 7 — Mansão Stark**
- Arquitetura.
- Sala principal.
- Garagem.
- Móveis.
- Ambientes internos.
- Interações.

**Etapa 8 — Torre Stark**
- Sala de convivência.
- Mini bar.
- Sala de jantar.
- Biblioteca.
- Academia.
- Laboratórios.
- Terraço.
- NPCs.

**Etapa 9 — Integração e polimento**
- Novas atividades.
- Integração com Free Roam.
- Otimização.
- Correção de colisões.
- Testes de transição e interação.

Não é necessário implementar todas as etapas em uma única alteração. Preserve o jogo funcional ao final de cada etapa.

---

# 12. CRITÉRIOS DE ACEITAÇÃO E TESTES

Teste obrigatoriamente:

1. Levantar, carregar e arremessar diferentes tipos de veículos.
2. Levantar e transportar pessoas.
3. Verificar diferenças de força entre armaduras.
4. Reparar veículos utilizando os raios das mãos.
5. Reconstruir estruturas preparadas para o sistema.
6. Restaurar cabos e equipamentos elétricos.
7. Entrar e sair da água sem transições quebradas.
8. Explorar o fundo do oceano em diferentes profundidades.
9. Encontrar cardumes, peixes, corais e animais.
10. Explorar naufrágios e instalações submarinas.
11. Completar a missão de reparação do cabo elétrico.
12. Resgatar pessoas e animais no ambiente aquático.
13. Entrar em lojas e restaurantes.
14. Testar portas, elevadores e interações com móveis.
15. Explorar todos os ambientes principais da Mansão Stark.
16. Explorar a garagem e os espaços residenciais.
17. Explorar os novos ambientes da Torre Stark.
18. Testar o mini bar, a sala de convivência e o terraço.
19. Verificar colisões e transições entre os ambientes.
20. Avaliar o desempenho com vários ambientes, animais e efeitos simultâneos.

---

# 13. RELATÓRIO FINAL

Ao terminar cada etapa, apresente:

- Funcionalidades implementadas.
- Arquivos criados e modificados.
- Sistemas existentes reutilizados.
- Recursos visuais adicionados.
- Animações implementadas.
- Interações que estão efetivamente funcionais.
- Missões disponíveis.
- Problemas encontrados.
- Testes realizados.
- Impacto no FPS e no consumo de memória.

Não declare uma funcionalidade como concluída apenas porque existe um modelo 3D ou um efeito visual. A funcionalidade precisa estar integrada e ser utilizável pelo jogador.

## RESULTADO ESPERADO

O Free Roam deve se transformar em um mundo aberto muito mais interativo.

O jogador deve conseguir voar sobre a cidade, pousar, entrar em uma loja, explorar a Torre Stark, visitar a Mansão Stark, levantar um veículo, carregar uma pessoa ferida, reparar uma instalação com seus raios e depois mergulhar no oceano para explorar recifes, naufrágios e instalações submarinas.

Quero que o ambiente deixe de ser apenas um cenário e passe a ser parte ativa da experiência de jogo.

**PRIORIZE QUALIDADE, FUNCIONALIDADE E INTEGRAÇÃO.** É melhor implementar menos ambientes e interações com acabamento excelente do que criar muitos espaços vazios e sistemas superficiais.