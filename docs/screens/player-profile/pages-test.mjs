// Installable app, and every page at five sizes without sideways scrolling (player box open and closed).
import { account, admin, B, browser, check, finish, retry, sleep } from "./lib.mjs"; const out = process.argv[2];
await finish(async () => {
  const u = await account("Pages"); const list = (await retry(() => u.db.from("playlists").insert({ name: "Long playlist name for the layout check" }).select("id").single())).data.id;
  await u.db.from("playlist_songs").insert({ playlist_id: list, position: 0, source: "spotify", external_id: "1".repeat(22), ext_title: "A song with a title that is much too long for a narrow phone screen", ext_artist: "Somebody with a long name, Somebody Else", ext_duration_ms: 200000 });
  const m = await fetch(B + "/manifest.webmanifest").then((r) => r.json()); const icons = await Promise.all(m.icons.map((i) => fetch(B + i.src).then((r) => r.ok && r.headers.get("content-type") === "image/png")));
  check("manifest: name, standalone, icons load", m.name === "AQSH Music" && m.display === "standalone" && icons.every(Boolean) && m.icons.some((i) => i.purpose === "maskable"));
  const paths = ["/", "/work", "/about", "/download", "/account", "/account/details", "/account/settings", "/account/preferences", "/account/library", "/account/playlists", `/account/playlists/${list}`, "/account/discover?q=alfaaz"];
  const one = async () => { const b = await browser(u, out);
    await b.go("/", 1440, 860); check("service worker runs", await b.ev("navigator.serviceWorker.ready.then(r=>!!r.active)")); await sleep(500); const inst = await b.send("Page.getInstallabilityErrors"); check("the browser finds it installable", (inst.installabilityErrors ?? []).filter((e) => e.errorId !== "in-incognito").length === 0, inst);
      await b.send("Network.emulateNetworkConditions", { offline: true, latency: 0, downloadThroughput: -1, uploadThroughput: -1 }); await b.workerOffline(); await b.send("Page.navigate", { url: B + "/work" }); check("offline: a page of our own", await b.until("/You’re offline/.test(document.body.innerText)", 6000), await b.ev("document.body.innerText.slice(0,200)")); await b.shot("offline"); check("no page errors", b.errors.length === 0, b.errors);
  };
  // Each page is opened once and measured at every size.
  const sizes = [[1440, 860], [1024, 700], [844, 390], [768, 1024], [390, 800], [320, 640]], wide = [];
  const layout = async (paths) => { const b = await browser(u, out);
    for (const p of paths) { await b.go(p, 1440, 860); if (await b.until("!!document.querySelector('.player')", 4000)) await b.ev("document.querySelector('.player-mini-open')?.click()");
      for (const [w, h] of sizes) { await b.size(w, h); await sleep(300);
        const r = await b.ev("[document.documentElement.scrollWidth,innerWidth,(()=>{const p=document.querySelector('.player[data-view=box]'),m=document.querySelector('main.account-page,main.site-page');if(!p||!m||innerWidth<901)return true;const l=p.getBoundingClientRect().left;return [...m.querySelectorAll('h1,h2,button,a,p,li')].every(e=>e.getBoundingClientRect().right<=l+1)})()]"); if (r[0] > r[1] || !r[2]) wide.push([p, w, r]); if (w === 390 || w === 1024) await b.shot(`p-${w}-${p.split("?")[0].replaceAll("/", "_").slice(0, 28)}`); } }
    check(`${paths.length} pages: no page errors`, b.errors.length === 0, b.errors); };
  await Promise.all([one(), layout(paths.slice(0, 6)), layout(paths.slice(6))]);
  check(`no sideways scrolling, nothing under the open box: ${paths.length} pages × ${sizes.map((s) => s[0]).join(", ")} px`, wide.length === 0, wide);
});
