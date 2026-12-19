import { broadcastProgress } from './state.js';

async function fetchSongsViaTab(genieUrl) {
  const genieTabs = await chrome.tabs.query({ url: 'https://www.genie.co.kr/*' });
  let tabId    = genieTabs[0]?.id;
  let tempTabId = null;

  if (!tabId) {
    const tab = await chrome.tabs.create({ url: genieUrl, active: false });
    tempTabId = tab.id;
    tabId     = tab.id;
    await new Promise(resolve => {
      const onUpdated = (id, info) => {
        if (id === tabId && info.status === 'complete') {
          chrome.tabs.onUpdated.removeListener(onUpdated);
          resolve();
        }
      };
      chrome.tabs.onUpdated.addListener(onUpdated);
    });
  } else {
    await chrome.tabs.update(tabId, { url: genieUrl });
    await new Promise(resolve => {
      const onUpdated = (id, info) => {
        if (id === tabId && info.status === 'complete') {
          chrome.tabs.onUpdated.removeListener(onUpdated);
          resolve();
        }
      };
      chrome.tabs.onUpdated.addListener(onUpdated);
    });
  }

  try {
    const results = await chrome.scripting.executeScript({
      target: { tabId },
      world: 'MAIN',
      func: async () => {
        const parseRows = doc => Array.from(doc.querySelectorAll('tr.list')).flatMap(row => {
          const title  = row.querySelector('.title.ellipsis')?.textContent?.trim();
          const artist = row.querySelector('.artist.ellipsis')?.textContent?.trim();
          return title && artist ? [{ title, artist }] : [];
        });
        const keyOf = s => `${s.title}|${s.artist}`;

        // 한 페이지에 최대 500곡이라 pg 파라미터로 다음 페이지를 이어서 가져옴 (최대 1000곡)
        const songs = parseRows(document);
        let prevFirst = songs[0] && keyOf(songs[0]);
        for (let pg = 2; pg <= 10 && songs.length; pg++) {
          const url = new URL(location.href);
          url.searchParams.set('pg', pg);
          const html = await (await fetch(url, { credentials: 'include' })).text();
          const pageSongs = parseRows(new DOMParser().parseFromString(html, 'text/html'));
          // 빈 페이지이거나, pg가 무시되어 같은 페이지가 반복되면 중단
          if (!pageSongs.length || keyOf(pageSongs[0]) === prevFirst) break;
          prevFirst = keyOf(pageSongs[0]);
          songs.push(...pageSongs);
        }
        return songs;
      },
    });
    return results[0]?.result || [];
  } finally {
    if (tempTabId !== null) chrome.tabs.remove(tempTabId).catch(() => {});
  }
}

export async function fetchGenieSongs(inputUrl) {
  const mxnmMatch = inputUrl.match(/mxnm=(\d+)/);
  const bgsqMatch = inputUrl.match(/bgsq=(\d+)/);
  const axnmMatch = inputUrl.match(/axnm=(\d+)/);

  let genieUrl;
  if (mxnmMatch) {
    genieUrl = `https://www.genie.co.kr/myMusic/myfolder?mxnm=${mxnmMatch[1]}`;
  } else if (bgsqMatch && axnmMatch) {
    genieUrl = `https://www.genie.co.kr/myMusic/profileRecommandDetail?bgsq=${bgsqMatch[1]}&axnm=${axnmMatch[1]}`;
  } else {
    throw new Error('Genie URL에서 mxnm 또는 bgsq/axnm 파라미터를 찾지 못했습니다.');
  }

  broadcastProgress({ step: 'Genie 플레이리스트 로딩 중...' });

  const songs = await fetchSongsViaTab(genieUrl);
  if (!songs.length) throw new Error('곡 목록을 불러오지 못했습니다. Genie에 로그인되어 있는지 확인해주세요.');

  broadcastProgress({ log: `총 ${songs.length}곡 가져옴`, logType: 'info' });
  return songs;
}
