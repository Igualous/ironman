// ---------------------------------------------------------------------------
// Background music through the official YouTube IFrame Player API
// (https://www.youtube.com/iframe_api):
//   music      Free Roam: a playlist (shuffled, starts at a random track)
//   menuMusic  main menu: one track on loop
// Browsers block autoplay with sound until the page gets a click/key: the menu
// track retries on the first user interaction.
//
// update(dt, active) runs every frame from main: the player is created the
// first time Free Roam is active (after the launch click, so autoplay is
// allowed), plays while active and pauses outside Free Roam (menu, Story).
// Volume = settings master × music (Settings → "Music volume", default low),
// eased, and dipped while JARVIS is speaking so his lines stay clear.
// Starts at a random track, shuffles, loops; a track that refuses embedding
// (errors 101/150) or is gone (100) is skipped. Without network the game
// simply runs silent.
// The player frame sits in a corner under the HUD, transparent and
// click-through; a small "now playing" tag shows each new track's title.
// ---------------------------------------------------------------------------
import { settings } from './settings.js';
import { jarvisVoice } from './jarvisVoice.js';

const DUCK = 0.45;            // music level while JARVIS talks

let apiPromise = null;
function loadApi() {
  if (window.YT?.Player) return Promise.resolve(window.YT);
  if (apiPromise) return apiPromise;
  apiPromise = new Promise((resolve, reject) => {
    const prev = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => { prev?.(); resolve(window.YT); };
    const s = document.createElement('script');
    s.src = 'https://www.youtube.com/iframe_api';
    s.async = true;
    s.onerror = () => { apiPromise = null; reject(new Error('YouTube API unavailable')); };
    document.head.appendChild(s);
  });
  return apiPromise;
}

const CSS = `
#bgMusic,#menuMusic{position:fixed;left:0;bottom:0;width:200px;height:200px;opacity:0;pointer-events:none;z-index:-1}
#nowPlaying{position:fixed;left:18px;bottom:18px;z-index:40;max-width:46vw;font-size:11px;letter-spacing:.14em;color:#6fe3ff;
  background:rgba(8,16,26,.6);border-left:2px solid #6fe3ff;padding:6px 10px;opacity:0;transition:opacity .6s;pointer-events:none;
  white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#nowPlaying.on{opacity:.85}
`;

let cssDone = false;

class Music {
  // src: { list } playlist or { video } single track on loop; announce: "now playing" tag
  constructor(id, src, { announce = true } = {}) {
    this.id = id;
    this.src = src;
    this.announce = announce;
    this.player = null;
    this.ready = false;
    this.failed = false;
    this.active = false;
    this.vol = 0;              // eased volume 0..100 actually sent
    this.sent = -1;
    this.lastId = null;
    this.started = false;
  }

  get target() {
    const base = (settings.get('master') ?? 0.8) * (settings.get('music') ?? 0.25) * 100;
    return base * (jarvisVoice.speaking ? DUCK : 1);
  }

  _create() {
    if (this.player || this.failed) return;
    if (!cssDone) { cssDone = true; const st = document.createElement('style'); st.textContent = CSS; document.head.appendChild(st); }
    const host = document.createElement('div'); host.id = this.id;
    const div = document.createElement('div'); div.id = this.id + 'Player';
    host.appendChild(div); document.body.appendChild(host);
    this.tag = document.getElementById('nowPlaying');
    if (!this.tag) { this.tag = document.createElement('div'); this.tag.id = 'nowPlaying'; document.body.appendChild(this.tag); }
    // autoplay with sound is refused before the first interaction: retry then
    const kick = () => { if (this.active && this.ready && this.player.getPlayerState?.() !== 1) this.player.playVideo(); };
    window.addEventListener('pointerdown', kick, true);
    window.addEventListener('keydown', kick, true);
    this.player = true;   // creating
    loadApi().then((YT) => {
      const one = this.src.video;
      this.player = new YT.Player(this.id + 'Player', {
        width: 200, height: 200,
        ...(one ? { videoId: one } : {}),
        playerVars: { ...(one ? { loop: 1, playlist: one } : { listType: 'playlist', list: this.src.list }), autoplay: 0, controls: 0, disablekb: 1, fs: 0, rel: 0, playsinline: 1, iv_load_policy: 3 },
        events: {
          onReady: () => {
            this.ready = true;
            this.player.setVolume(0);
            this.player.setLoop(true);
            this._start();
          },
          onStateChange: (e) => {
            if (e.data === YT.PlayerState.PLAYING) {
              if (!this.active) this.player.pauseVideo();
              this._announce();
            }
            // single track: loop it
            if (e.data === YT.PlayerState.ENDED && one && this.active) { this.player.seekTo(0, true); this.player.playVideo(); }
          },
          // 2 bad id, 5 html5 error, 100 removed, 101/150 embedding disabled
          onError: () => { try { this.player.nextVideo(); } catch { /* ignore */ } },
        },
      });
    }).catch(() => { this.failed = true; });
  }

  // start at a random track (the playlist ids arrive a moment after onReady)
  _start(tries = 0) {
    if (this.src.video) { this.started = true; if (this.active) this.player.playVideo(); return; }
    const ids = this.player.getPlaylist?.() || [];
    if (!ids.length && tries < 20) { setTimeout(() => this._start(tries + 1), 300); return; }
    this.player.setShuffle(true);
    this.started = true;
    if (!this.active) return;
    if (ids.length) this.player.playVideoAt(Math.floor(Math.random() * ids.length));
    else this.player.playVideo();
  }

  _announce() {
    if (!this.announce) return;
    const d = this.player.getVideoData?.();
    if (!d?.video_id || d.video_id === this.lastId || !d.title) return;
    this.lastId = d.video_id;
    this.tag.textContent = `♪ ${d.title}`;
    this.tag.classList.add('on');
    clearTimeout(this._tagT);
    this._tagT = setTimeout(() => this.tag.classList.remove('on'), 5000);
  }

  update(dt, active) {
    if (active && !this.player) this._create();
    if (!this.ready) { this.active = active; return; }
    if (active !== this.active) {
      this.active = active;
      if (active) {
        if (!this.started) this._start();
        else this.player.playVideo();
      } else {
        this.player.pauseVideo();
        if (this.announce) this.tag.classList.remove('on');
        this.vol = 0;
      }
    }
    if (!active) return;
    // single track: wrap just before the end (no gap, no end screen)
    if (this.src.video && (this._loopT = (this._loopT || 0) + dt) > 0.25) {
      this._loopT = 0;
      const d = this.player.getDuration?.() || 0, ct = this.player.getCurrentTime?.() || 0;
      if (d > 5 && ct > d - 0.6) this.player.seekTo(0, true);
    }
    const tgt = this.target;
    // fade in on start / resume, quicker dip for JARVIS
    const rate = tgt < this.vol ? 60 : 18;
    this.vol += Math.sign(tgt - this.vol) * Math.min(Math.abs(tgt - this.vol), rate * Math.min(dt, 0.1));
    const v = Math.round(this.vol);
    if (v !== this.sent) { this.sent = v; this.player.setVolume(v); }
  }
}

export const music = new Music('bgMusic', { list: 'PLXwdHknhd4HhNeSZrgxng2W56cMgP0dHh' });
export const menuMusic = new Music('menuMusic', { video: 'K3pnZQFxKq0' }, { announce: false });
