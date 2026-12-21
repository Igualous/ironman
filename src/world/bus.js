// Tiny global event bus shared by the world systems (activities, crime,
// villains, reputation...). Events used so far:
//   kill {enemy} · event:complete {ev,score,rank,stats} · event:fail {ev}
//   activity:done {id,kind,medal,time,score,record} · collect {id,cat}
//   secret {id} · achievement {id,tier} · poi {key} · district {id}
//   suit {id} · ability {suit} · damage {amount} · land {}
const L = new Map();
export const bus = {
  on(ev, fn) { let a = L.get(ev); if (!a) L.set(ev, (a = [])); a.push(fn); return () => this.off(ev, fn); },
  off(ev, fn) { const a = L.get(ev); if (!a) return; const i = a.indexOf(fn); if (i >= 0) a.splice(i, 1); },
  emit(ev, data) {
    const a = L.get(ev); if (!a) return;
    for (const fn of a.slice()) { try { fn(data); } catch (e) { console.warn('[bus]', ev, e); } }
  },
};
