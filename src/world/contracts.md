# Contrato de eventos do bus (src/world/bus.js)
Reputacao/noticias/historico (src/world/reputation) CONSOMEM; villains/heroes EMITEM. Todos os campos opcionais exceto id/name.
- `villain:appeared`  { id, name, region?, pos?{x,z} }
- `villain:defeated`  { id, name, region?, pos?{x,z}, civSaved?, collateral?, boss?:bool }
- `villain:escaped`   { id, name, region?, pos? }
- `hero:met`          { id, name, kind?:'patrol'|'fight'|'rescue'|'ally'|'rooftop', region?, pos? }
- `bigevent:start`    { id, name, region?, pos? }
- `bigevent:end`      { id, name, result:'won'|'partial'|'lost', region?, pos?, civSaved?, civLost?, collateral? }
Emitidos pela reputacao (qualquer sistema pode ouvir):
- `fame:outcome` { ev, cls:'success'|'partial'|'fail'|'escape'|'damage'|'rescue', delta } · `fame:level` { level, name, up } · `news:new` { item }
Eventos de ocorrencia (manager): `event:complete` {ev,time} (activities) e `event:fail` {ev,reason} (emitido pela reputacao).
