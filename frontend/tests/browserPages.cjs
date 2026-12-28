// Pictures of invented pages for the browser card, taken as the browser would send them, and the events around them.
const phone = { width: 500, height: 828 }, desk = { width: 1280, height: 720 }
const stay = (title, sky) => `<body style="margin:0;font:16px sans-serif;color:#222"><div style="height:430px;background:linear-gradient(${sky},#f7efe2);position:relative"><div style="position:absolute;left:60px;bottom:0;width:300px;height:210px;background:#5d7486;border-radius:18px 18px 0 0"></div><div style="position:absolute;right:50px;bottom:0;width:80px;height:290px;background:#3f7d58;border-radius:60px 60px 0 0"></div></div><main style="padding:26px;margin-top:-22px;border-radius:24px;background:#fff;position:relative"><h1 style="font-size:28px;margin:0 0 10px">${title}</h1><p>2 guests · 1 bedroom · garden view</p><button style="font-size:18px;padding:14px 26px;border:0;border-radius:12px;background:#d33b5c;color:#fff">Reserve</button></main></body>`
const table = '<body style="margin:0;font:15px sans-serif"><nav style="background:#23344d;color:#fff;padding:18px 30px">Invented Ledger</nav><table style="width:92%;margin:30px auto;border-collapse:collapse">' + [...Array(12)].map((_, i) => `<tr style="border-bottom:1px solid #ddd"><td style="padding:11px">Invoice ${100 + i}</td><td>Green corner</td><td>${i * 7 + 12} euros</td></tr>`).join('') + '</table></body>'
async function pictures(browser) {
  const page = await browser.newPage(), take = async (html, size) => { await page.setViewportSize(size); await page.setContent(html); return { size, data: (await page.screenshot({ type: 'jpeg', quality: 60 })).toString('base64') } }
  const all = { first: await take(stay('A room by the garden', '#8fc3e8'), phone), again: await take(stay('A room by the garden ', '#8fc3e7'), phone), second: await take(stay('A house on the hill', '#e8b48f'), phone), wide: await take(table, desk) }
  await page.close()
  return all
}
/** The events of one browser, for `send`. */
function story(send, agentSessionId) {
  let id = 0
  const event = event => send({ plugin: 'agent-browser', instanceId: 'agent-browser', channel: 'browser', message: { type: 'session.event', agentSessionId, browserSession: 'default', event } })
  const does = (action, params = {}, data) => { event({ type: 'command', id: String(++id), action, params, timestamp: id * 10 }); if (data) event({ type: 'result', id: String(id), action, data, timestamp: id * 10 + 5 }) }
  return { does, frame: ({ size, data }) => event({ type: 'frame', data, metadata: { deviceWidth: size.width, deviceHeight: size.height } }), at: url => event({ type: 'url', url }) }
}
module.exports = { pictures, story }
