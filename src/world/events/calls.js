// ---------------------------------------------------------------------------
// Incoming calls: police dispatch, JARVIS or Pepper offer an activity. The
// player accepts (U) or declines (I); an unanswered call lapses. Accepted
// calls become tracked, discovered events through the normal manager.
// ---------------------------------------------------------------------------
import { spawnableTypes, isLive } from './registry.js';
import { audio } from '../../audio.js';
import { t } from '../../i18n/index.js';

const SENDERS = {
  police: { name: 'HARBOR DISPATCH', color: '#6fa8ff', types: ['holdup', 'convoy', 'gang', 'cinderwing', 'villain', 'chase', 'gangop', 'gangbase', 'tilt'] },
  jarvis: { name: 'JARVIS', color: '#6fe3ff', types: ['drones', 'investigate', 'datacache', 'rings', 'droneRace'] },
  pepper: { name: 'PEPPER', color: '#ffb36f', types: ['ledge', 'towerfire', 'datacache', 'rings', 'trapped', 'indfire', 'gale'] },
};
const LINE = {
  holdup: 'Armed men inside a cash office on the avenue. Officers are holding the perimeter.',
  convoy: 'A bank truck just left its route with a hostage on board. We are losing it.',
  gang: 'We traced a crew to a warehouse. Too many guns for a patrol team.',
  villain: 'Our sensors flagged a known armored threat inside city limits. It is not hiding. Can you go and make it regret that?',
  cinderwing: 'Something with wings is burning rooftops. Our helicopters will not go near it.',
  drones: 'Unknown drones are sweeping a district. I can mark where they are heading.',
  investigate: 'An encrypted relay is pinging from a block I cannot reach. Worth a look.',
  datacache: 'I picked up research drives dropped on rooftops. They will not stay hidden for long.',
  rings: 'I laid out a flight course. It is good practice and I am curious about your time.',
  droneRace: 'A rival drone challenged you on an open channel. I would not decline.',
  chase: 'A vehicle is running from officers across the grid. I can track it for you.',
  gangop: 'Patrol units spotted a known gang operation. They are armed and dug in.',
  gangbase: 'We finally located a hideout. If you go in, expect an alarm and backup.',
  tilt: 'A structure is leaning over a street. I am clearing traffic, but nobody can hold it.',
  trapped: 'People are trapped and rescue crews cannot get to them. Can you reach them?',
  gale: 'The wind is picking up fast and loose objects are sliding towards a street. I need hands out there.',
  indfire: 'An industrial fire is spreading and workers are still inside. Please hurry.',
  ledge: 'Someone is hanging from a ledge on a high-rise. I am worried, please hurry.',
  towerfire: 'There is a fire in a tower and people at the windows. Can you get there?',
};
const CSS = `#evCall { display: none; position: absolute; left: 24px; bottom: 170px; width: 330px; padding: 9px 12px; background: rgba(3,14,24,0.86); border: 1px solid var(--hud-dim); border-left: 3px solid var(--cc); font-family: Rajdhani, 'Segoe UI', sans-serif; color: var(--hud); pointer-events: none; }
#evCall b { color: var(--cc); letter-spacing: 0.2em; font-size: 12px; } #evCall p { margin: 4px 0 6px; font-size: 13px; } #evCall .k { font-size: 11px; letter-spacing: 0.14em; opacity: 0.8; }
#evCall .bar { height: 2px; background: var(--cc); margin-top: 5px; transform-origin: left; }`;

export class Calls {
  constructor(mgr) {
    this.mgr = mgr; this.pending = null; this.next = mgr.time + 80 + Math.random() * 40;
    const st = document.createElement('style'); st.textContent = CSS; document.head.appendChild(st);
    this.el = document.createElement('div'); this.el.id = 'evCall';
    (document.getElementById('hud') || document.body).appendChild(this.el);
    this.enabled = true;
  }
  offer(force = null) {
    const m = this.mgr, c = m.ctx, d = m.save.data;
    const done = Object.values(d.completed).reduce((a, b) => a + b, 0);
    const keys = Object.keys(SENDERS).sort(() => Math.random() - 0.5);
    for (const k of keys) {
      const S = SENDERS[k];
      const defs = spawnableTypes().filter((t) => S.types.includes(t.id) && (!force || t.id === force) && (t.minCompleted || 0) <= done
        && !((d.cooldowns[t.id] || 0) > m.time) && !m.events.some((e) => e.type === t.id)).sort(() => Math.random() - 0.5);
      for (const def of defs) {
        const pos = def.pickLocation?.(c, c.player.position);
        if (!pos) continue;
        this.pending = { sender: k, S, def, pos, t: 22, T: 22 };
        this.el.style.setProperty('--cc', S.color);
        this.el.style.display = 'block'; this.dirty = true;
        audio.ui?.(740);
        m.ui.toast('INCOMING CALL', S.name, 'special');
        return this.pending;
      }
    }
    return null;
  }
  accept() {
    const p = this.pending; if (!p) return false;
    const m = this.mgr; this.close();
    if (m.events.length >= m.config.maxLive + 1) return false;
    const ev = m.create(p.def.id, p.pos, {});
    ev.discovered = true; ev.fromCall = p.sender; ev.expireAt = m.time + 700;
    m.save.data.tracked = ev.id; m.save.data.calls.accepted++; m.save.touch();
    m.ui.toast('CALL ACCEPTED', `${ev.name} marked on your tracker`, ev.category);
    m.ctx.hud.jarvis(`${SENDERS[p.sender].name.split(' ')[0]} marked ${t(ev.name).toLowerCase()} for you.`, 'JARVIS');
    this.next = m.time + 130 + Math.random() * 100;
    return ev;
  }
  decline(missed = false) {
    const p = this.pending; if (!p) return false;
    this.close();
    const m = this.mgr, c = m.save.data.calls;
    if (missed) c.missed++; else c.declined++;
    m.save.touch(); this.next = m.time + 110 + Math.random() * 90;
    return true;
  }
  close() { this.pending = null; this.el.style.display = 'none'; }
  update(dt) {
    const m = this.mgr, c = m.ctx;
    if (this.pending) {
      const p = this.pending; p.t -= dt;
      if (p.t <= 0) { this.decline(true); return; }
      if (this.dirty || ((p.t * 4) | 0) !== p.q) {
        p.q = (p.t * 4) | 0; this.dirty = false;
        this.el.innerHTML = `<b>INCOMING CALL · ${p.S.name}</b><p>${LINE[p.def.id] || p.def.name}</p><div class="k">U ACCEPT · I DECLINE</div><div class="bar" style="transform:scaleX(${(p.t / p.T).toFixed(2)})"></div>`;
      }
      return;
    }
    if (!this.enabled || m.time < this.next) return;
    this.next = m.time + 20;
    const busy = c.player.indoors || c.player.dead || m.events.some((e) => e.state === 'active' || e.scale === 'large') || m.events.length >= m.config.maxLive;
    if (busy) return;
    if (this.offer()) this.next = m.time + 300;     // re-armed when answered or lapsed
  }
}
