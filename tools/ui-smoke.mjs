// Optional browser regression: no real DSH profile, credentials, devices or network.
// PLAYWRIGHT_PATH can point to a local installation; BROWSER_PATH to Edge/Chromium.
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import fs from 'node:fs'
import assert from 'node:assert/strict'

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright')
const assets = fileURLToPath(new URL('../public/', import.meta.url))
const destination = process.env.SCREENSHOTS
if (destination) fs.mkdirSync(destination, {recursive:true})
const origin = 'http://desk.test'
const prefix = '/dsh-html-panel/'
const browser = await chromium.launch({headless:true, executablePath:process.env.BROWSER_PATH || undefined})

function fixtures() {
  const now = Date.now()
  const stamp = new Date(now).toISOString()
  const root = {id:'demo', label:'大管家', device:'演示设备'}
  const nodes = [
    {id:'guide', parentId:'demo', tier:1, title:'工作区导览', status:'run', statusText:'运行中'},
    {id:'notes', parentId:'guide', tier:2, title:'整理更新记录', status:'idle', statusText:'空闲'},
    {id:'review', parentId:'demo', tier:1, title:'移动端检查', status:'idle', statusText:'空闲'}
  ].map(node => ({...node, device:'演示设备', updatedAt:stamp}))
  const binding = {available:true, sessionId:'guide', resolvedBy:'config'}
  const messages = [
    {seq:1,role:'user',time:stamp,text:'今天的工作从哪里开始？'},
    {seq:2,role:'assistant',time:stamp,text:'你可以先在 **任务** 里看今天的进度。\n\n- 查看最近任务和事件流\n- 把需要跟进的事项加入本机待办\n- 在右侧查看子任务的运行状态'},
    {seq:3,role:'user',time:stamp,text:'怎么快速切换页面？'},
    {seq:4,role:'assistant',time:stamp,text:'按 Ctrl + K 打开搜索，输入页面名称后按回车。手机上可以直接点底部的导航栏。'}
  ]
  const target = {remoteHost:'relay.example.test',remotePort:443,mode:'https'}
  return {
    cluster:{interconnect:true,self:{instanceId:'demo', name:'演示设备'}, peers:[{instanceId:'worker',name:'演示节点',online:true}]},
    host:{disks:[],memory:{total:16*2**30,free:10*2**30}},
    board:{configured:true,source:{origin:'demo'},events:[],tasks:['核对工作区的页面布局','整理更新记录','检查手机端导航'].map((title,i)=>({
      id:'demo-'+i,title,state:['review','done','open'][i],owner:'demo',node:'worker',evidenceCount:i,updatedAt:now-i*120000,
      ...(i===0?{butlerRun:{runId:'r-123',deviceId:'worker',workspaceId:'docs',harness:'codex',status:'review'}}:{})
    }))},
    tiers:{root,nodes},
    alerts:{generatedAt:stamp,alerts:[],counts:{high:0,medium:0,low:0}},
    'butler/sessions':{root,nodes,binding,remote:[],generatedAt:stamp},
    'butler/dialog':{available:true,title:'工作区导览 · 演示',sessionId:'guide',messages,state:{status:'idle',statusText:'空闲'},counts:{events:4}},
    'butler/context':{available:true,used:8192,limit:65536},
    'butler/continuity':{available:true,firstBoundAt:new Date(now-7200000).toISOString(),rebuildCount:0},
    'butler/route':{prefs:{default:'auto'},devices:[{name:'worker',managed:true,actual:{mode:'frp'},health:'up',availableModes:['auto','iroh','frp'],latencyMs:42,preference:'auto'}]},
    'butler/frp':{ok:true,peers:[{name:'worker',source:'config',configured:target,effective:target}]}
  }
}

async function check(width,height,colorScheme) {
  const ctx = await browser.newContext({viewport:{width,height},locale:'zh-CN',colorScheme,reducedMotion:'reduce',serviceWorkers:'block'})
  const page = await ctx.newPage()
  page.setDefaultTimeout(5000)
  const errors = []
  const requests = new Map()
  const data = fixtures()
  let connected = false
  const q = s => page.locator(s)
  const shot = async name => {
    if (!destination) return
    await page.screenshot({path:path.join(destination,name+'-'+width+'-'+colorScheme+'.png'),animations:'disabled'})
  }
  const navigate = async name => {
    await q('.nav-item[data-page="'+name+'"]').click()
    await q('#page-'+name).waitFor()
    assert.equal(await q('.nav-item[aria-current="page"]').getAttribute('data-page'),name)
    const wide = await page.evaluate(() => [...document.querySelectorAll('html,.app,.page:not([hidden]),.page-body,.chat-head,.bind-bar,.composer,.side')]
      .filter(e => e.clientWidth && e.scrollWidth > e.clientWidth+1).map(e=>e.className||e.localName))
    assert.deepEqual(wide,[],width+' overflow on '+name+' : '+wide.join(', '))
  }
  page.on('pageerror',e => errors.push(e.message))
  await ctx.route('**/*',route => {
    const req = route.request()
    const url = new URL(req.url())
    if (url.origin !== origin || req.method() !== 'GET') {
      errors.push('unexpected origin or write: '+req.method()+' '+url.pathname)
      return route.abort()
    }
    const file = url.pathname.slice(prefix.length)
    if (url.pathname.startsWith(prefix) && ['index.html','index.css','index.js'].includes(file)) {
      return route.fulfill({path:path.join(assets,file)})
    }
    const key = file.startsWith('api/') ? file.slice(4) : ''
    requests.set(key,(requests.get(key)||0)+1)
    if (connected && Object.hasOwn(data,key)) return route.fulfill({json:data[key]})
    return route.fulfill({status:404,json:{}})
  })
  const assertClean = async () => {
    assert.deepEqual(errors,[])
    assert.deepEqual(await page.evaluate(() => window.__panelErrors),[])
    assert.deepEqual(await page.evaluate(() => window.__panelBootLog.filter(s=>s.endsWith(':fail'))),[])
  }
  try {
    await page.goto(origin+prefix+'index.html')
    await q('body[data-dialog="missing"]').waitFor()
    await navigate('butler')
    await assertClean()
    assert.equal(await q('#dialogList .msg').count(),0)
    assert.match(await q('#dialogEmpty').innerText(),/404/)
    assert.ok(await q('#prompt').isDisabled())
    assert.equal(await q('html').getAttribute('data-theme'),colorScheme)
    await shot('offline')
    if (width <= 760) {
      await q('#sessionDetails').click()
      assert.ok(await q('#contUptime').isVisible())
      await q('#sessionDetails').click()
      await q('#mobileTheme').click()
      await q('#mobileTheme').click()
      await q('#mobileCommand').click()
    } else {
      await q('[data-theme-option="dark"]').click()
      await q('#railToggle').click()
      assert.equal(await q('#railToggle').getAttribute('aria-expanded'),'false')
      await q('#commandOpen').click()
    }
    await q('#command[open]').waitFor()
    await page.keyboard.press('Escape')
    await q('#command').waitFor({state:'hidden'})
    await page.keyboard.press('Control+k')
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('Enter')
    await q('#page-tasks').waitFor()
    await q('#tab-events').click()
    assert.ok(await q('#panel-events').isVisible())
    await q('#tab-tasks').click()
    const todo = '检查页面切换'
    await q('#todoInput').fill(todo)
    await q('#todoInput').press('Enter')
    const row = q('#todoList li').filter({hasText:todo})
    await row.locator('input').check()
    await assertClean()
    await page.reload()
    await row.waitFor()
    assert.equal(await q('html').getAttribute('data-theme'),'dark')
    assert.ok(await row.locator('input').isChecked())
    await row.locator('button').click()
    assert.equal(await row.count(),0)
    if (width > 760) {
      assert.equal(await q('#railToggle').getAttribute('aria-expanded'),'false')
      await q('#railToggle').click()
      await q('[data-theme-option="system"]').click()
    }
    await navigate('butler')
    if (width <= 760) await q('#mobileTheme').click()
    assert.equal(await q('html').getAttribute('data-theme'),colorScheme)
    connected = true
    await q('#welcomeRefresh').click()
    await q('body[data-dialog="real"][data-butler="real"][data-board="real"]').waitFor()
    assert.equal(await q('#dialogList .msg').count(),4)
    assert.ok(await q('#sendBtn').isDisabled())
    if (width<=1200) {
      await q('#drawerBtn').click()
      await q('body.drawer #hier').waitFor()
      await page.keyboard.press('Escape')
      await q('#hier').waitFor({state:'hidden'})
    }
    await page.keyboard.press('Control+k')
    await q('#commandInput').fill('trace')
    await page.keyboard.press('Enter')
    assert.equal(await q('#tab-trajectory').getAttribute('aria-selected'),'true')
    await q('#tab-dialogue').click()
    await page.keyboard.press('Control+k')
    await q('#commandInput').fill('frp')
    await page.keyboard.press('Enter')
    await q('body[data-page="settings"][data-route="real"][data-frp="real"]').waitFor()
    assert.match(await q('#routeTable').innerText(),/worker/)
    assert.match(await q('#frpTable').innerText(),/worker/)
    const before = requests.get('butler/frp')
    await Promise.all([page.waitForResponse(r=>r.url().endsWith('/api/butler/frp')), q('#frpRefresh').click()])
    assert.ok(requests.get('butler/frp')>before)
    for (const name of ['cluster','memory','tasks','settings','butler']) {
      await navigate(name)
      if (name === 'tasks') {
        const firstTask = q('#taskList .item').first()
        await firstTask.waitFor()
        assert.match(await firstTask.textContent(), /待验收/)
        assert.match(await firstTask.textContent(), /r-123/)
        assert.doesNotMatch(await firstTask.textContent(), /可接手/)
      }
      if (destination) await q('.toast.show').waitFor({state:'hidden'})
      await shot(name)
    }
    await page.keyboard.press('Control+k')
    await q('#command[open]').waitFor()
    await shot('search')
    await assertClean()
    console.log('PASS', width+'×'+height, colorScheme)
  } finally {
    await ctx.close()
  }
}
try {
  for (const layout of [[1366,840,'light'],[1280,800,'dark'],[900,720,'light'],[390,844,'dark'],[320,640,'light']]) await check(...layout)
} finally {
  await browser.close()
}
