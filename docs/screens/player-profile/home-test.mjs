// The home page's songs (uploads by default, the listener's playlists from 20 songs), and the sign-in, sign-up and account pages at three sizes.
import { account, browser, check, finish, retry, sleep } from "./lib.mjs"; const out = process.argv[2];
await finish(async () => {
  const u = await account("Home"), ids = []; const lib = () => retry(() => u.db.from("playlists").insert({ name: "Twenty" }).select("id").single()); const list = (await lib()).data.id;
  const art = "https://i.scdn.co/image/ab67616d00001e02ff9ca10b55ce82ae553c8228";
  const row = (i) => ({ playlist_id: list, position: i, source: "spotify", external_id: String(i).padStart(22, "0"), ext_title: `Playlist song ${i}`, ext_artist: "Somebody", ext_artwork: art, ext_duration_ms: 200000 });
  const add = async (from, to) => { const r = await retry(() => u.db.from("playlist_songs").insert(Array.from({ length: to - from }, (_, k) => row(from + k)))); if (r.error) throw r.error; }; await add(0, 19);
  const [g, b] = await Promise.all([browser(null, out), browser(u, out)]);
  const songs = "[...document.querySelectorAll('.collage-tile[data-song]')].map(t=>t.dataset.song)";
  const guest = async () => {
    const real = (await g.go("/work", 1440, 860), await g.until("!!document.querySelector('.player')"), 1); await g.go("/"); check("home for everyone: the uploaded songs are in the collage", real && await g.until(`${songs}.length>0&&${songs}.every(x=>/^[0-9a-f-]{36}$/.test(x))`)); await sleep(3500);
    const i = await g.ev("document.querySelector('.collage-tile[data-song]').dataset.index"); await g.ev(`document.querySelector('.collage-tile[data-index="${i}"]').click()`); await g.until(`document.querySelector('.collage-tile[data-index="${i}"]').hasAttribute('data-current')`); await sleep(1500); await g.shot("home-upload"); await g.ev(`document.querySelector('.collage-tile[data-index="${i}"]').click()`); check("…and pressing one plays it", await g.until("document.querySelector('.player').dataset.state==='playing'", 20000));
    for (const [w, h] of [[1440, 860], [1024, 700], [390, 800]]) for (const p of ["/login", "/signup", "/forgot-password"]) { await g.go(p, w, h); await g.until("!!document.querySelector('.auth-main form')"); await g.shot(`auth-${w}${p.replace("/", "-")}`);
      const r = await g.ev("(()=>{const a=document.querySelector('.auth-brand').getBoundingClientRect(),m=document.querySelector('.auth-main').getBoundingClientRect(),l=document.querySelector('.auth-logo').getBoundingClientRect();return {wide:document.documentElement.scrollWidth<=innerWidth,logo:l.height>60&&l.width>40,side:a.right<=m.left+1,top:a.bottom<=m.top+1}})()"); check(`${p} at ${w}px: logo ${w >= 1024 ? "beside" : "above"} the form`, r.wide && r.logo && (w >= 1024 ? r.side : r.top), r); }
  };
  const mine = async () => {
    await b.go("/", 1440, 860); await b.until("!!document.querySelector('.player')"); await sleep(2500); check("19 playlist songs: still the default home page", !(await b.ev("document.querySelector('[data-hero]')")) && await b.ev(`${songs}.every(x=>!x.startsWith('spotify'))`));
    await add(19, 24); await b.go("/"); check("20 or more: the home page shows the playlist's songs", await b.until(`${songs}.filter(x=>x.startsWith('spotify:')).length>=10`), await b.ev(songs)); await sleep(6500); await b.shot("home-personal");
    check("…with one of them in front, named, and its cover loaded", await b.ev("/Playlist song/.test(document.querySelector('.hero-bar .sr-only').innerText)&&(()=>{const i=document.querySelector('.collage-tile[data-current] img');return i.complete&&i.naturalWidth>0})()"), await b.ev("document.querySelector('.hero-bar').innerText"));
    for (const [w, h] of [[1440, 860], [390, 800]]) for (const p of ["/account/details", "/account/settings", "/account", "/account/password"]) { await b.go(p, w, h); await b.until("!!document.querySelector('main h1')"); await b.shot(`acc-${w}${p.replaceAll("/", "-")}`); check(`${p} at ${w}px fits`, await b.ev("document.documentElement.scrollWidth<=innerWidth")); }
    await b.go("/account"); check("no username yet: the profile asks them to choose, nothing is made up from the email", await b.ev("/Choose your own username/.test(document.querySelector('main').innerText)&&!/pp-Home/i.test(document.querySelector('main').innerText)"));
  };
  await Promise.all([guest(), mine()]); check("no page errors", g.errors.length + b.errors.length === 0, [g.errors, b.errors]);
});
