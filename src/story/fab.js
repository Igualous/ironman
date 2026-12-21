import { UPGRADES } from './campaign.js';

// ---------------------------------------------------------------------------
// Fabrication bay: spend R&D points (earned by completing missions) on suit
// upgrades. Purchases persist in the save and apply to the Mark II/III the
// story hands the player. Resolves when the player closes the bay.
// ---------------------------------------------------------------------------
export function openFabrication(mission, { title = 'FABRICATION BAY', requireOne = false, note = '' } = {}) {
  const save = mission.save;
  mission.story.setWantsLock(false);
  return new Promise((resolve) => {
    let bought = 0;
    const render = () => {
      const rows = UPGRADES.map((u) => {
        const lv = save.upgradeLevel(u.id);
        const maxed = lv >= u.max;
        const can = !maxed && save.data.rnd >= u.cost;
        return `<div class="upRow"><div><div class="n">${u.name}</div><div class="d">${u.desc}</div><div class="lv">${'■'.repeat(lv)}${'□'.repeat(u.max - lv)}</div></div>
          <button class="sBtn" data-up="${u.id}" ${can ? '' : 'disabled'}>${maxed ? 'MAX' : `FABRICATE · ${u.cost}`}</button></div>`;
      }).join('');
      const el = mission.ui.gameOpen(`<div class="gt">J.A.R.V.I.S. · ${title}</div><div class="gh">R&D POINTS: ${save.data.rnd}</div>
        <div class="gd">${note || 'Upgrades apply to every Mark II and Mark III the campaign gives you. Earn R&D points by completing missions.'}</div>
        ${rows}
        <div style="margin-top:12px"><button class="sBtn primary" id="fabDone" ${requireOne && bought === 0 && save.data.rnd >= 2 ? 'disabled' : ''}>CLOSE BAY</button></div>`, 'holo');
      el.style.right = '28px'; el.style.top = '90px'; el.style.width = 'min(460px, 92vw)';
      el.querySelectorAll('[data-up]').forEach((b) => b.addEventListener('click', () => {
        const u = UPGRADES.find((x) => x.id === b.dataset.up);
        if (save.buyUpgrade(u.id, u.cost)) {
          bought++;
          mission.sfx.success();
          mission.audio.suitUp?.();
          mission.bark('jarvis', `${u.name.toLowerCase()} fabricated and integrated, sir.`);
        }
        render();
      }));
      el.querySelector('#fabDone').addEventListener('click', () => {
        mission.ui.gameClose();
        mission.story.setWantsLock(true);
        resolve(bought);
      });
    };
    render();
  });
}
