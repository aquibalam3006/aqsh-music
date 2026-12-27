// The player box, search and playlist pages, listens. Plays the newest published song and Spotify results; writes only test-account rows.
import { account, admin, browser, check, finish, retry, sleep } from "./lib.mjs"; const out = process.argv[2];
// Three independent parts, each with its own account and browser, at the same time.
const part = (name, work) => async () => {
  const u = await account(name), b = await browser(u, out), heard = () => retry(() => admin.from("listens").select("source, song_id, external_id, ext_title").eq("user_id", u.id));
  await work({ u, ...b, heard }); check(`${name}: no page errors`, b.errors.length === 0, b.errors);
};
const home = part("home", async ({ u, ev, until, go, shot, heard }) => {
  await go("/", 1440, 860); await until("!!document.querySelector('.player')");
  check("home, nothing played: only the small disc at the side, no bar at the bottom", await ev("(()=>{const p=document.querySelector('.player'),r=p.getBoundingClientRect();return p.dataset.view==='mini'&&r.left>innerWidth-120&&r.bottom<innerHeight-100})()"));
  await sleep(3500); await shot("home-mini");
  await ev("document.querySelector('.player-play').click()");
  check("play: the box opens at the side", await until("document.querySelector('.player').dataset.view==='box'&&document.querySelector('.player').getBoundingClientRect().left>innerWidth-400"));
  check("…and the song plays", await until("document.querySelector('.player').dataset.state==='playing'&&document.querySelector('audio').currentTime>0.5", 20000));
  const labels = await ev("[...document.querySelectorAll('.player button,.player input')].map(e=>e.ariaLabel??e.innerText).join('|')");
  check("the box has save, add to playlist, seek, shuffle, previous, pause, next, repeat, volume", ["Save ", "to a playlist", "Seek", "Shuffle", "Previous", "Pause", "Next", "Repeat", "Volume"].every((x) => labels.includes(x)), labels);
  check("Prev and Next of the collage stay clear of the box", await ev("[...document.querySelectorAll('.hero-bar button')].every(b=>b.getBoundingClientRect().right<=document.querySelector('.player').getBoundingClientRect().left)"));
  await sleep(700); await shot("home-box");
  await ev("document.querySelector('.player [data-heart]').click()"); check("heart saves the song", await until("document.querySelector('.player [data-heart]').ariaPressed==='true'"));
  let saved; for (let i = 0; i < 20 && !saved?.length; i++) { await sleep(250); saved = (await retry(() => admin.from("saved_songs").select("song_id").eq("user_id", u.id))).data; } check("…in the database", saved.length === 1);
  await ev("document.querySelector('.player [data-add]').click()"); check("plus opens its menu inside the screen", await until("(()=>{const m=document.querySelector('.player .add-menu');if(!m)return false;const r=m.getBoundingClientRect();return r.left>=0&&r.right<=innerWidth&&r.bottom<=innerHeight})()", 4000));
  await sleep(300); await shot("box-plus");
  const type = (sel, v) => ev(`(()=>{const i=document.querySelector(${JSON.stringify(sel)});Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(i,${JSON.stringify(v)});i.dispatchEvent(new Event('input',{bubbles:true}));setTimeout(()=>i.form.requestSubmit(),60)})()`);
  await type(".player .add-menu input", "Side list"); check("a new playlist from the box", await until("/Created/.test(document.querySelector('.player .add-menu')?.innerText??'')"));
  await ev("document.querySelector('.player [aria-label^=\"Repeat\"]').click()"); check("repeat switches", await ev("new Promise(r=>setTimeout(()=>r(document.querySelector('.player [aria-label^=\"Repeat\"]').ariaPressed==='true'),200))"));
  await ev("document.querySelector('.player-close').click()"); check("minimise: back to the disc, still playing", await until("document.querySelector('.player').dataset.view==='mini'&&document.querySelector('.player').dataset.state==='playing'", 3000));
  let L;
  for (let i = 0; i < 100; i++) { L = (await heard()).data; if (L.length) break; await sleep(300); } check("after 20 seconds the song counts as heard", L.length === 1 && L[0].source === "aqsh", L);
});
const search = part("search", async ({ u, ev, until, go, shot, heard, size }) => {
  await go("/account/discover?q=gulabi%20aankhen", 1440, 860); let L; check("search: a large top result, then rows", await until("!!document.querySelector('.top-result')&&document.querySelectorAll('.song-row').length>2", 25000));
  await sleep(1200); await shot("search");
  check("rows have heart and plus, no 'Open in Spotify'", await ev("!/Open in Spotify/.test(document.body.innerText)&&[...document.querySelectorAll('.song-row')].every(r=>r.querySelector('[data-heart]')&&r.querySelector('[data-add]'))"));
  await ev("document.querySelector('.top-result-play').click()");
  check("a Spotify song plays in the side box, in Spotify's own player", await until("document.querySelector('.player')?.dataset.kind==='spotify'&&!!document.querySelector('.player iframe[src*=\"open.spotify.com\"]')", 15000));
  check("…and nothing opens under the row", await ev("!document.querySelector('main iframe')"));
  const plays = await until("document.querySelector('.player').dataset.state==='playing'", 20000); check("…it starts by itself", plays); await sleep(1500); await shot("search-spotify");
  const SHAPE = "(()=>{const p=document.querySelector('.player'),q=(s)=>p.querySelector(s)?.getBoundingClientRect(),o=p.getBoundingClientRect();return {w:Math.round(o.width),head:p.querySelector('.player-head span').innerText,parts:['.player-art','.player-now','.player-seek','.player-transport'].map(x=>{const r=q(x);return r?[Math.round(r.left-o.left),Math.round(r.width),r.height>0]:null}),inside:o.bottom<=innerHeight}})()";
  const ours = await ev(SHAPE); check("same box as an upload: artwork, title, seek bar, buttons in the same places", ours.w === 336 && ours.head === "Now playing" && ours.parts.every((x) => x && x[2]) && ours.parts[0][1] >= 250 && ours.inside, ours);
  check("…with the same buttons as an upload, and no cross", await ev("(()=>{const l=[...document.querySelectorAll('.player button,.player input')].map(e=>e.ariaLabel??e.innerText).join('|');return ['Minimise','Save','to a playlist','Seek','Shuffle','Previous','Pause','Next','Repeat','Mute','Volume'].every(x=>l.includes(x))&&!/Stop|close/i.test(l)})()"));
  // Every window height: rows one under the other, nothing on top of anything, Spotify's strip last and reachable by scrolling.
  for (const [w, h] of [[1536, 700], [1366, 600], [1093, 520], [1920, 1000], [1440, 860]]) {
    await size(w, h); await sleep(350);
    const lay = await ev("(()=>{const p=document.querySelector('.player');p.scrollTop=0;const k=[...p.children].filter(e=>e.offsetHeight).map(e=>{const r=e.getBoundingClientRect();return [e.className.split(' ')[0],Math.round(r.top),Math.round(r.bottom),Math.round(e.scrollHeight-e.clientHeight)]});const o=p.getBoundingClientRect();p.scrollTop=9999;const f=p.querySelector('iframe').getBoundingClientRect();const seen=Math.round(f.height)===80&&f.bottom<=o.bottom+1&&f.top>=o.top;p.scrollTop=0;return {k,seen,inside:o.bottom<=innerHeight&&o.top>=0}})()");
    check(`${w}×${h}: nothing overlaps, Spotify's strip is last and scrolls into view`, lay.seen && lay.inside && lay.k.at(-1)[0] === "external-player" && lay.k.every((r, i) => !i || r[1] >= lay.k[i - 1][2]), lay);
    if (h === 700) await shot("spotify-1536x700");
  }
  check("the time runs", await until("/^0:0[2-9]/.test(document.querySelector('.player-time').innerText)", 8000), await ev("document.querySelector('.player-progress').innerText"));
  await ev("(()=>{const i=document.querySelector('.player-seek');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(i,'500');i.dispatchEvent(new Event('input',{bubbles:true}))})()"); await sleep(2500);
  check("the seek bar moves the Spotify song", await ev("(()=>{const v=+document.querySelector('.player-seek').value;return v>=480&&v<750&&document.querySelector('.player').dataset.state==='playing'})()"), await ev("document.querySelector('.player-progress').innerText+' '+document.querySelector('.player-seek').value"));
  if (plays) { check("…our pause button pauses it", (await ev("document.querySelector('.player-play').click()"), await until("document.querySelector('.player').dataset.state==='paused'", 6000))); await ev("document.querySelector('.player-play').click()"); check("…and play resumes it", await until("document.querySelector('.player').dataset.state==='playing'", 8000)); }
  const title = () => ev("document.querySelector('.player .player-title').innerText"), t1 = await title(); await ev("document.querySelector('.player [aria-label=Next]').click()"); check("Next goes to another song", await until(`document.querySelector('.player .player-title').innerText!==${JSON.stringify(t1)}`, 15000));
  const queue = async () => { await ev("document.querySelector('.player-queue-toggle[aria-expanded=false]')?.click()"); await sleep(300); return ev("[...document.querySelectorAll('.player-queue-item')].map(e=>[e.querySelector('.player-queue-title').innerText,e.querySelector('.player-queue-text .player-muted').innerText])"); };
  const q = await queue(), results = await ev("[...document.querySelectorAll('main .song-title,main .top-result h3')].map(e=>e.innerText.trim())"); await shot("spotify-queue"); await ev("document.querySelector('.player-queue-toggle').click()");
  console.log("seed", JSON.stringify(q?.[0]), "then", JSON.stringify(q?.slice(1, 8)));
  check("the queue is the song and songs related to it, not the other results", q.length > 3 && q[0][0] === t1 && q.slice(1).filter((x) => results.includes(x[0])).length <= 2 && q.slice(1).filter((x) => x[1].split(", ").some((a) => q[0][1].split(", ").includes(a))).length >= 2, { q, results });
  await ev("document.querySelector('.player [data-heart]').click()"); check("heart in the box saves the Spotify song", await until("document.querySelector('.player [data-heart]').ariaPressed==='true'"));
  await until("document.querySelector('.player').dataset.state==='playing'", 15000);
  check("no row of account links above the page", await ev("!document.querySelector('nav[aria-label=Account]')")); await ev("document.querySelector('[data-profile]').click()"); await until("!!document.querySelector('.profile-menu')"); await ev("[...document.querySelectorAll('.profile-menu a')].find(a=>a.innerText==='Profile').click()"); await until("location.pathname==='/account'"); await sleep(1500);
  check("it keeps playing on another page", await ev("document.querySelector('.player').dataset.state==='playing'&&!!document.querySelector('.player iframe')"));
  for (let i = 0; i < 70; i++) { L = (await heard()).data; if (L.some((x) => x.source === "spotify")) break; await sleep(300); } check("the Spotify song counts as heard too", L.some((x) => x.source === "spotify" && x.ext_title), L);
  await until("document.querySelector('.player').dataset.state==='playing'", 15000); await ev("window.__f=document.querySelector('.player iframe');document.querySelector('.player-close').click()"); await sleep(2500); await shot("spotify-mini");
  check("minimise: the disc, the song goes on in the same player, its strip visible", await ev("(()=>{const p=document.querySelector('.player'),f=p.querySelector('iframe'),r=f.getBoundingClientRect(),d=p.querySelector('.player-mini').getBoundingClientRect();return p.dataset.view==='mini'&&p.dataset.state==='playing'&&f===window.__f&&f.isConnected&&Math.round(r.height)===80&&r.bottom<=innerHeight&&r.right<=innerWidth&&r.left>0&&d.bottom<r.top&&d.right<=innerWidth&&d.left>innerWidth-120})()"));
  const at = await ev("document.querySelector('.player').querySelector('.player-mini').style.getPropertyValue('--p')"); await sleep(2000); check("…its ring moves on", +(await ev("document.querySelector('.player-mini').style.getPropertyValue('--p')")) > +at);
  await ev("document.querySelector('.player-mini-open').click()"); check("…and the box opens again without restarting it", await until("document.querySelector('.player').dataset.view==='box'&&window.__f===document.querySelector('.player iframe')&&window.__f.isConnected&&document.querySelector('.player').dataset.state==='playing'", 4000));
  // Playlist page
  const liked = (await retry(() => admin.from("playlists").select("id").eq("user_id", u.id).eq("name", "Liked songs").single())).data.id;
  await go(`/account/playlists/${liked}`); check("playlist page: no 'Open in Spotify'; heart and plus on the song", await ev("!/Open (in Spotify|on YouTube)/.test(document.body.innerText)&&!!document.querySelector('.song-row [data-heart]')&&!!document.querySelector('.song-row [data-add]')"));
  await shot("playlist"); await ev("document.querySelector('.song-row .song-play').click()"); check("its songs play in the box too", await until("document.querySelector('.player').dataset.kind==='spotify'", 6000));
  await ev("document.querySelector('.song-row [aria-label^=Remove][type=submit]').click()"); check("a song can be removed from the playlist", await until("document.querySelectorAll('.song-row').length===0"));
});
const phone = part("phone", async ({ u, ev, until, go, shot, heard }) => {
  await go("/", 390, 800); await until("!!document.querySelector('.player')"); await sleep(3200); await shot("phone-home");
  check("phone: a small pill", await ev("(()=>{const r=document.querySelector('.player').getBoundingClientRect();return document.querySelector('.player').dataset.view==='mini'&&r.right<=innerWidth&&r.left>=0&&r.height<90})()"));
  await ev("document.querySelector('.player-mini-open').click()"); await until("document.querySelector('.player').dataset.view==='box'"); await sleep(600); await shot("phone-box");
  check("phone: the box fits the screen with every control in view", await ev("(()=>{const r=document.querySelector('.player').getBoundingClientRect(),v=document.querySelector('.player-volume').getBoundingClientRect();return r.top>=0&&r.bottom<=innerHeight&&r.right<=innerWidth&&v.bottom<=innerHeight})()"));
  await go("/account/discover?q=gulabi", 390, 800); await until("!!document.querySelector('.top-result')", 25000); await ev("document.querySelector('.top-result-play').click()"); await until("!!document.querySelector('.player iframe')"); await sleep(2500); await shot("phone-spotify-pill");
  check("phone: a Spotify song shows the same pill, its player under it", await ev("(()=>{const p=document.querySelector('.player'),r=p.getBoundingClientRect(),f=p.querySelector('iframe').getBoundingClientRect();return p.dataset.view==='mini'&&r.height<190&&f.height>=80&&f.bottom<=innerHeight})()"));
  await ev("window.__f=document.querySelector('.player iframe');document.querySelector('.player-mini-open').click()"); await until("document.querySelector('.player').dataset.view==='box'"); await sleep(700); await shot("phone-spotify"); check("phone: no cross on the pill", await ev("!document.querySelector('.player [aria-label^=Stop]')")); check("phone: opening the box doesn't restart it", await ev("window.__f===document.querySelector('.player iframe')&&window.__f.isConnected"));
  check("phone: the same box fits the screen", await ev("(()=>{const r=document.querySelector('.player').getBoundingClientRect();const f=document.querySelector('.player iframe').getBoundingClientRect();return r.top>=70&&r.bottom<=innerHeight&&f.height===80&&document.querySelector('.player-volume').getBoundingClientRect().bottom<=innerHeight&&document.documentElement.scrollWidth<=innerWidth})()"));
});
await finish(() => Promise.all([home(), search(), phone()]));
