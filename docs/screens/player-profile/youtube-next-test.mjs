// Next after a YouTube song from the search. Uses about 2-4 of the day's 100 YouTube searches. Writes only to its own throwaway account.
import { account, browser, check, finish, sleep } from "./lib.mjs";
const queries = process.argv.length > 2 ? process.argv.slice(2) : ["gulabi aankhen", "alan walker faded"];
await finish(async () => {
  const { ev, until, go, errors } = await browser(await account("ytnext"));
  for (const q of queries) {
    await go(`/account/discover?q=${encodeURIComponent(q)}&in=youtube`, 1440, 860); await until("!!document.querySelector('.top-result-play,.song-row .song-play')", 25000); await sleep(800);
    await ev("document.querySelector('.top-result-play,.song-row .song-play').click()");
    check(`${q}: plays from YouTube`, await until("document.querySelector('.player')?.dataset.kind==='youtube'", 8000));
    check(`${q}: …and starts by itself`, await until("document.querySelector('.player').dataset.state==='playing'", 15000));
    const title = await ev("document.querySelector('.player .player-title').innerText");
    check(`${q}: Next becomes possible`, await until("!document.querySelector('.player [aria-label=Next]').disabled&&!!document.querySelector('.player-queue-toggle')", 20000));
    await ev("document.querySelector('.player-queue-toggle[aria-expanded=false]')?.click()"); await sleep(400);
    const list = await ev("[...document.querySelectorAll('.player-queue-item .player-queue-text')].map(e=>e.innerText.replace(/\\n/g,' – '))"); console.log(list?.slice(0, 16).join("\n"), "\n… of", list?.length);
    await ev("document.querySelector('.player [aria-label=Next]').click()");
    check(`${q}: Next plays another YouTube song`, await until(`document.querySelector('.player .player-title').innerText!==${JSON.stringify(title)}&&document.querySelector('.player').dataset.kind==='youtube'&&document.querySelector('.player').dataset.state==='playing'`, 20000), await ev("document.querySelector('.player').innerText.slice(0,200)"));
  }
  check("no page errors", errors.length === 0, errors);
});
