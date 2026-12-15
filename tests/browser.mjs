// Exercise controls in a fresh local Chrome profile. This harness never edits game state.
import { chromium } from 'playwright'
import { mkdir,writeFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { recorder } from '../tools/capture.mjs'
const args = process.argv.slice(2)
const folder = 'captures/' + (args.find(s=>s.startsWith('--name='))?.slice(7)||'review')
await mkdir(folder, {recursive:true})
const full = args.includes('--mission')
const url = new URL(process.env.IRON_URL || 'http://127.0.0.1:5173/')
url.searchParams.set('debug','')
for(const key of ['webgl','fast']) if(args.includes('--'+key)) url.searchParams.set(key,'')
const width=Number(args.find(s=>s.startsWith('--width='))?.slice(8))||1440
const viewport={width,height:Number(args.find(s=>s.startsWith('--height='))?.slice(9))||Math.floor(width*9/16)}
const browser=await chromium.launch({channel:'chrome',headless:true})
const page=await browser.newPage({viewport,recordVideo:args.includes('--video')?{dir:folder,size:viewport}:undefined})
const record=args.includes('--record')?await recorder(page,folder,viewport):null
let finish
await page.addInitScript(()=>{
  let last
  const frames=window.missionFrames=[]
  function tick(now){
    // Ignore hidden scene compilation during the loader. Only measure the
    // interval where the user sees the mission, including its first frame.
    const live=document.body?.dataset.mode==='play'
    if(live && last!==undefined)frames.push(now-last)
    last=live?now:undefined
    requestAnimationFrame(tick)
  }
  requestAnimationFrame(tick)
})
const errors=[]
if(url.protocol==='file:')page.on('request',request=>{
  if(/^https?:/.test(request.url()))errors.push('Unexpected remote dependency '+request.url().slice(0,160))
})
page.on('pageerror',e=>{errors.push(e.message);console.log('Error',e.stack)})
let reports=0
page.on('console',msg=>{
  if(msg.type()!=='error'&&msg.type()!=='warning')return
  if(reports++<5)console.log(msg.text().slice(0,600))
  if(errors.length<5&&(msg.type()==='error'||/invalid|failed|writeMask|error/i.test(msg.text())))errors.push(msg.text().slice(0,200))
})
const press=k=>page.keyboard.press(k)
const wait=ms=>page.waitForTimeout(ms)
const snap=async name=>{
  const info=await page.evaluate(()=>window.game&&[game.mode,game.n,Math.round(game.fps),game.g.renderer.info.render.triangles,game.state.wave,game.p.hp,game.state.kills,game.age.toFixed(1),game.lock?.kind,game.state.result,!!document.pointerLockElement])
  console.log(name, JSON.stringify(info))
  await page.screenshot({path:folder+'/'+name+'.jpg',quality:94})
}
const go=async key=>page.locator('[data-do='+key+']:visible').first().click()
const at=async t=>page.waitForFunction(x=>game.age>x||game.mode==='end',t,{timeout:25000})
try{
  await page.goto(url.href)
  await page.waitForFunction(()=>window.game?.n>5,null,{timeout:25000})
  await wait(880)
  const runtime=await page.evaluate(()=>{
    const device=game.g.renderer.backend
    const adapter=device.device?.adapterInfo||device.adapter?.info
    const canvas=game.g.renderer.domElement
    return {renderer:device.isWebGPUBackend?'WebGPU':'WebGL 2',high:game.g.high,
      vendor:adapter?.vendor,architecture:adapter?.architecture,description:adapter?.description,
      width:canvas.width,height:canvas.height}
  })
  console.log('Renderer',runtime)
  if(record){finish=await record();await wait(1800)}
  await snap('menu')
  if(!full){
    await go('inspect');await wait(660);await snap('inspect')
    const finish=async title=>page.getByTitle(title,{exact:true}).click()
    await finish('Porcelain');await wait(430);await snap('porcelain')
    await finish('Cobalt')
    await page.mouse.move(width*.65,viewport.height*.58)
    await page.mouse.down()
    await page.mouse.move(width*.46,viewport.height*.64,{steps:14})
    await page.mouse.up()
    await page.mouse.wheel(0,-310)
    await wait(410);await snap('cobalt')
    await finish('Vermilion')
    await press('Escape')
    await go('controls');await wait(350);await snap('controls')
    await press('Escape');await go('settings');await wait(360);await snap('settings')
    await press('Escape')
  }
  await go('deploy')
  if(!args.includes('--skip')){
    await at(1.05);await snap('lift')
    await at(2.66);await snap('gate')
    await at(4.49);await snap('departure')
  }else await press('Space')
  await page.waitForFunction(()=>game.mode==='play',null,{timeout:22000})
  await at(.83);await snap('field')
  if(!full){
    await press('q')
    await page.mouse.down()
    await page.mouse.down({button:'right'})
    await wait(430);await snap('salvo')
    await page.keyboard.down('w');await page.keyboard.down('Space')
    await press('Shift');await wait(880);await snap('flight')
    await page.mouse.up({button:'right'});await page.mouse.up()
    await page.keyboard.up('w');await page.keyboard.up('Space')
    await press('p');await wait(400);await snap('pause')
    await go('resume');await wait(510);await snap('resumed')
    if(args.includes('--defeat')){
      await page.keyboard.down('s')
      await press('Shift')
      await wait(1800);await page.keyboard.up('s');await snap('boundary')
      await page.waitForFunction(()=>game.mode==='end',null,{timeout:55000})
      await wait(600);await snap('defeat')
      assert.equal(await page.evaluate(()=>game.state.result),'defeat')
      await go('retry');await wait(820);await snap('retry')
      assert.equal(await page.evaluate(()=>game.p.hp),1000)
      await press('p');await go('home')
      await page.waitForFunction(()=>game.mode==='menu')
    }
  }else{
    await page.mouse.down()
    await page.mouse.down({button:'right'})
    const held=new Set(),seen=new Set()
    const key=async(k,on)=>{
      if(on && !held.has(k)){await page.keyboard.down(k);held.add(k)}
      if(!on && held.has(k)){await page.keyboard.up(k);held.delete(k)}
    }
    const until=Date.now()+150000
    let nextShot=4
    while(Date.now()<until){
      const [t,mode,locked,count,wave,hp,x,z,death,course,arrival,sweep]=await page.evaluate(()=>[game.state.time,game.mode,!!game.lock,game.state.remaining,game.state.wave,game.p.hp,game.p.pos.x,game.p.pos.z,game.state.bossDeath,game.input.forward.z,game.state.arrival,game.state.boss?.sweep?.age])
      if(mode==='end')break
      if(!locked&&count)await press('q')
      if(arrival>0 && arrival<1.22&&!seen.has('entrance')){seen.add('entrance');await snap('cerberus')}
      if(sweep>.82&&!seen.has('charge')){seen.add('charge');await snap('charge')}
      if(sweep>2.31&&!seen.has('sweep')){seen.add('sweep');await snap('sweep')}
      if(sweep>2.81&&!seen.has('trail')){seen.add('trail');await snap('trail')}
      const right=Math.cos(t*1.06)>0
      const ascending=sweep!==undefined && sweep!==null
      await key('d',right&&!ascending);await key('a',!right&&!ascending)
      await key('w',!ascending&&course<-.42&&z>(wave===1?24:wave===2?4:-12))
      await key('s',ascending&&sweep<.68)
      await key('Space',ascending?sweep>1.14:t%8.2>5.9 && !(wave===3&&t>37&&t<43))
      if(record && !death && !arrival && wave===3){
        for(const time of [30.1,46.3]){
          if(!seen.has(time)&&t>=time){seen.add(time);await press('Shift')}
        }
      }
      if(t>=nextShot){nextShot+=5;await snap('battle-'+Math.floor(t))}
      if(death&&!seen.has(1)){seen.add(1);await snap('collapse')}
      if(death>3.4&&!seen.has(2)){seen.add(2);await snap('detonation')}
      await wait(100)
    }
    await wait(1000);await snap('result')
    if(record)await wait(2100)
    assert.equal(await page.evaluate(()=>game.state.result),'victory')
    assert.ok(seen.has('sweep'),'boss used its core sweep')
    const timings=await page.evaluate(()=>{
      const list=window.missionFrames.sort((a,b)=>a-b)
      const round=x=>+x.toFixed(2)
      const quantile=q=>round(list[Math.floor(q*(list.length-1))])
      return {
        frames:list.length,averageFPS:round(1000*list.length/list.reduce((a,b)=>a+b,0)),
        medianMs:quantile(.5),p95Ms:quantile(.95),p99Ms:quantile(.99),longestMs:quantile(1),
        framesOver25ms:list.filter(t=>t>25).length,seconds:round(game.state.time),
        kills:game.state.kills,armor:game.p.hp,result:game.state.result
      }
    })
    console.log('Mission',timings)
    await writeFile(folder+'/mission.json',JSON.stringify({browser:browser.version(),recording:!!record,...runtime,...timings},null,2))
  }
  assert.deepEqual(errors,[])
} catch(e){
  await snap('error').catch(()=>{})
  throw e
} finally{
  try{if(finish)await finish()}
  finally{await page.context().close();await browser.close()}
}
