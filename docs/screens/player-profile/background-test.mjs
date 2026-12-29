// Playing with the tab in the background. Writes only to its own throwaway account. Needs `next start -p 3123`.
import { account, browser, check, finish, sleep } from "./lib.mjs";
await finish(async () => {
  const { send, ev, until, go, errors } = await browser(await account("background"));
  const me = (await send("Target.getTargetInfo")).targetInfo.targetId;
  let other;
  const hide = async () => { other = (await send("Target.createTarget", { url: "about:blank" })).targetId; await send("Target.activateTarget", { targetId: other }); return until("document.hidden", 5000); };
  const show = async () => { await send("Target.closeTarget", { targetId: other }); await send("Target.activateTarget", { targetId: me }); return until("!document.hidden", 5000); };
  await go("/", 1440, 860); await until("!!document.querySelector('.player')");
  // Repeat all, so there is a next song however small the catalogue is.
  await ev("document.querySelector('.player-play').click()"); await until("!!document.querySelector('.player [aria-label^=Repeat]')");
  await ev("document.querySelector('.player [aria-label^=Repeat]').click()");
  check("an upload plays", await until("document.querySelector('audio').currentTime>0.5", 25000));
  check("the tab is really hidden", await hide());
  await ev("(()=>{const a=document.querySelector('audio');window.__at=a.currentTime;a.addEventListener('pause',()=>window.__paused??=a.currentTime)})()");
  check("hidden: the song goes on", (await until("document.querySelector('audio').currentTime>window.__at+6", 15000)) && (await ev("window.__paused===undefined")));
  // Inside the `ended` event: has the next song been asked to play by the time it is over?
  await ev("(()=>{const a=document.querySelector('audio');window.__starts=[];a.addEventListener('ended',()=>{window.__sync=!a.paused&&!a.ended});a.addEventListener('playing',()=>window.__starts.push(a.currentTime));a.currentTime=a.duration-2})()");
  check("hidden: the next song starts by itself", await until("window.__sync!==undefined&&!document.querySelector('audio').paused&&document.querySelector('audio').currentTime>1&&document.querySelector('audio').currentTime<60", 30000), await ev("JSON.stringify([window.__sync,window.__starts,document.querySelector('audio').currentTime])"));
  check("…started within the ended event", await ev("window.__sync===true"));
  check("lock screen: title and state", await ev("!!navigator.mediaSession.metadata?.title&&navigator.mediaSession.playbackState==='playing'"));
  await show();
  await go("/account/discover?q=gulabi%20aankhen", 1440, 860); await until("!!document.querySelector('.song-row')", 25000); await sleep(1500);
  // Uploads come first in the results: go down the rows to the first YouTube one.
  for (let i = 0; i < 12 && (await ev("document.querySelector('.player')?.dataset.kind")) !== "youtube"; i++) { await ev(`document.querySelectorAll('.top-result-play,.song-row .song-play')[${i}]?.click()`); await sleep(700); }
  const kind = await ev("document.querySelector('.player')?.dataset.kind"); console.log("search song plays in:", kind);
  const state = (s, ms) => until(`document.querySelector('.player').dataset.state==='${s}'`, ms);
  if (kind === "youtube" && (await state("playing", 25000))) {
    await sleep(3000); check("the tab is hidden again", await hide()); check("YouTube: pauses when hidden", await state("paused", 6000), await ev("document.hidden+' '+document.querySelector('.player').innerText.slice(0,150)"));
    await show(); check("YouTube: goes on by itself when shown again", await state("playing", 10000));
    await ev("document.querySelector('.player-play').click()"); await state("paused", 6000); await hide(); await sleep(800); await show(); await sleep(2500);
    check("YouTube: stays paused if the listener paused it", await ev("document.querySelector('.player').dataset.state==='paused'"));
  } else check("YouTube: a video started", false, await ev("document.querySelector('.player').innerText"));
  check("no page errors", errors.length === 0, errors);
});
