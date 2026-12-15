import * as T from 'three/webgpu'
import {createRenderer} from './render.js'
import {createVanguard} from './vanguard.js'
import {createWorld} from './world.js'
import {createHostiles} from './hostiles.js'
import {createCombat} from './combat.js'
import {createHud,duration} from './hud.js'
import {drawMark} from './wordmark.js'

const {PI,cos,sin,atan2,asin,exp,max,min,hypot}=Math
const {clamp,damp,lerp}=T.MathUtils
const V=T.Vector3
const $=id=>document.getElementById(id)
const body=document.body,canvas=$('screen')
const ease=(x,lo=0,hi=1)=>T.MathUtils.smoothstep(x,lo,hi)
const wrap=a=>atan2(sin(a),cos(a))
const errors=[]
function report(e){
  const msg=e.message||e.reason?.message||String(e)
  errors.push(msg)
  if(body.dataset.mode==='boot')$('stage').textContent='Startup interrupted · '+msg
  else { $('diagnostics').hidden=false;$('diagnostics').textContent=msg }
}
window.addEventListener('error',report)
window.addEventListener('unhandledrejection',report)
drawMark()
boot().catch(e=>{report(e);console.error(e)})

async function boot(){
  const g=await createRenderer(canvas)
  const {scene,camera,renderer}=g
  $('stage').textContent='Loading the foundry'
  const [mech,world,hostiles]=await Promise.all([
    createVanguard(scene,g.atlas),createWorld(scene),createHostiles(scene,g.atlas)
  ])
  const hud=createHud(camera)
  const combat=createCombat(scene,world,hostiles)
  const {audio,p,state}=combat
  const backend=renderer.backend.isWebGPUBackend?'WebGPU':'WebGL 2'
  const adapter=renderer.backend.device?.adapterInfo||renderer.backend.adapter?.info
  const device=adapter?.description||[adapter?.vendor,adapter?.architecture].filter(Boolean).join(' ')||'not exposed'
  const settings={volume:68,sensitivity:100,resolution:100,shake:true,stats:false}
  const finishes=Array.from($('finishes').children)
  let selected='Vermilion'
  try{
    const stored=JSON.parse(localStorage.getItem('astra-iron-options')||'{}')
    for(const key of Object.keys(settings))if(typeof settings[key]===typeof stored[key])settings[key]=stored[key]
    selected=localStorage.getItem('astra-iron-finish')||selected
  }catch{}
  function paint(button){
    for(const finish of finishes)finish.setAttribute('aria-pressed',String(finish===button))
    $('colorName').textContent=button.title
    mech.paint(button===finishes[0]?null:button.style.getPropertyValue('--color'))
  }
  paint(finishes.find(button=>button.title===selected)||finishes[0])
  let mode='menu',panel='',age=0,time=0,t0=0,count=0,fps=0,frames=0,avg=0,last=0
  let yaw=0,pitch=.126,armDist=13.15,lock=null,locked=false,assist=null
  let drag=false,orbit=.57,elevation=.066,distance=13.78,previous=66,door=0,exposure=0,focus=10
  let introKick=false,ready=false,pauseOrigin=false
  const keys=new Set(),mouse=new T.Vector2(),pointer=new T.Vector2()
  const tmp=new V(),axis=new V(),right=new V(),dir=new V(),staging=new V()
  const input={move:new V(),forward:new V(),aim:new V(),target:null,muzzle:mech.muzzle,launcher:mech.launcher}
  const params=new URLSearchParams(location.search)
  const testing=params.has('debug')||location.hostname==='127.0.0.1'||location.hostname==='localhost'
  if(testing)window.game={g,p,input,state,mech,world,hostiles,combat,get n(){return frames},get fps(){return fps},get age(){return age},get mode(){return mode},get lock(){return lock}}
  function preferences(){
    for(const name of Object.keys(settings)){
      const el=$(name)
      if(el.type==='checkbox')el.checked=settings[name]
      else el.value=settings[name]
    }
    $('senValue').textContent=settings.sensitivity+'%'
    $('scaleValue').textContent=settings.resolution+'%'
    $('volValue').textContent=settings.volume+'%'
    audio.volume(settings.volume/100)
    $('diagnostics').hidden=!settings.stats
    document.querySelector('[data-do=mute] use').setAttribute('href',settings.volume?'#sound':'#muted')
  }
  function change(key,value){
    settings[key]=value
    if(key==='resolution')g.resize(value/100)
    preferences()
    try{localStorage.setItem('astra-iron-options',JSON.stringify(settings))}catch{}
  }
  for(const key of Object.keys(settings))$(key).oninput=e=>{
    change(key,e.target.type==='checkbox'?e.target.checked:+e.target.value)
  }
  if(params.has('stats'))settings.stats=true
  g.resize(settings.resolution/100);preferences()
  function resetInput(){
    keys.clear()
    for(const k of ['dash','jump','jumpPressed','fire','missile','walk'])input[k]=false
  }
  function capture(){
    if(document.pointerLockElement===canvas||!canvas.requestPointerLock)return
    try{canvas.requestPointerLock()?.catch(()=>{})}catch{}
  }
  function release(){
    if(document.pointerLockElement)document.exitPointerLock()
  }
  function show(page=''){
    panel=page
    $('overlay').hidden=!page
    for(const el of $('overlay').children)el.hidden=el.id!==page
    if(page){resetInput();release();audio.idle()}
  }
  function switchMode(next){
    mode=next;age=0
    $('combat').classList.remove('arrival')
    if(ready)body.dataset.mode=next
    if(next!=='play')hud.clear()
    pauseOrigin=false;show()
    if(next!=='play'&&next!=='intro')release()
    resetInput()
  }
  function home(){
    hostiles.reset();combat.fx.reset()
    p.pos.set(0,0,86);p.vel.set(0,0,0)
    Object.assign(p,{hit:0,dash:0,recoil:0,firing:false,boost:false,grounded:true,missileCD:0})
    door=exposure=0;lock=assist=null;locked=false
    switchMode('menu')
  }
  function start(){
    combat.reset()
    yaw=-.064;pitch=.087;armDist=13.15
    camera.fov=combatFov()
    input.forward.set(0,0,-1)
    input.target=lock=assist=null;locked=false
    door=exposure=1;focus=100
    mech.root.rotation.y=PI
    switchMode('play')
    follow(.01)
  }
  function intro(){
    switchMode('intro')
    capture();audio.ui('deploy')
    introKick=false
    $('location').style.opacity=0
    door=0
  }
  function pause(){
    pauseOrigin=true;show('pause')
  }
  function act(action){
    audio.start()
    if(action!=='deploy')audio.ui('select')
    switch(action){
      case 'deploy':intro();break
      case 'skip':if(mode==='intro'){capture();start()}break
      case 'home':home();break
      case 'resume':pauseOrigin=false;show();capture();break
      case 'retry':capture();start();break
      case 'controls':case 'settings':show(action);break
      case 'inspect':
        if(mode==='menu'&&!panel){orbit=.57;elevation=.066;distance=13.78;switchMode('inspect')}
        break
      case 'back':
        if(panel==='pause')act('resume')
        else if(panel)show(pauseOrigin?'pause':'')
        else if(mode==='inspect'||mode==='end')home()
        else if(mode==='play'||mode==='intro')pause()
        break
      case 'mute':
        if(settings.volume)previous=settings.volume
        change('volume',settings.volume?0:previous)
        break
      case 'fullscreen':
        if(document.fullscreenElement)document.exitFullscreen().catch(()=>{})
        else body.requestFullscreen?.().catch(()=>{})
        break
    }
  }
  for(const button of document.querySelectorAll('button')){
    button.addEventListener('click',()=>{
      button.blur();act(button.dataset.do)
      if(button.dataset.do==='paint'){
        paint(button)
        try{localStorage.setItem('astra-iron-finish',button.title)}catch{}
      }
    })
    button.addEventListener('pointerenter',()=>audio.ui('hover'))
  }
  document.addEventListener('contextmenu',e=>e.preventDefault())
  document.addEventListener('pointerlockchange',()=>{
    if(!document.pointerLockElement&&!panel&&(mode==='play'||mode==='intro'))pause()
  })
  window.addEventListener('blur',()=>{
    resetInput();drag=false
    if(!panel&&(mode==='play'||mode==='intro'))pause()
  })
  document.addEventListener('keydown',e=>{
    if(!ready||e.metaKey||e.altKey||e.repeat)return
    const k=e.code
    if(k==='KeyM')act('mute')
    else if(k==='KeyF')act('fullscreen')
    else if(k==='Backquote')change('stats',!settings.stats)
    else if(k==='Escape'||k==='KeyP')act('back')
    else if(!panel){
      if(k==='Enter'&&e.target.tagName==='BUTTON')return
      if(k==='KeyV'&&mode==='menu')act('inspect')
      else if(k==='KeyV'&&mode==='inspect')home()
      else if(k==='Enter'&&mode==='menu')introWithSound()
      else if((k==='Space'||k==='Enter')&&mode==='intro')act('skip')
      else if(mode==='end'&&k==='Enter')act('retry')
      else if(mode==='play'){
        keys.add(k)
        if(k==='Space')input.jumpPressed=true
        if(k==='ShiftLeft'||k==='ShiftRight')input.dash=true
        if(k==='KeyQ')toggleLock()
        if(k==='KeyE')cycle(1)
      }
      if(['Space','Enter','Tab','ArrowUp','ArrowDown','ArrowLeft','ArrowRight'].includes(k)&&mode==='play')e.preventDefault()
    }
  })
  function introWithSound(){audio.start();intro()}
  document.addEventListener('keyup',e=>keys.delete(e.code))
  document.addEventListener('mousedown',e=>{
    if(panel||e.target!==canvas)return
    if(mode==='play'){
      capture()
      if(e.button===0)input.fire=true
      if(e.button===2)input.missile=true
      if(e.button===1)toggleLock()
    }else if(mode==='inspect')drag=true
    else if(mode==='intro'&&age>.33)act('skip')
  })
  document.addEventListener('mouseup',e=>{
    if(e.button===0)input.fire=drag=false
    if(e.button===2)input.missile=false
  })
  document.addEventListener('mousemove',e=>{
    if(panel)return
    if(mode==='play'&&!locked){
      const sensitivity=settings.sensitivity*.000023
      yaw+=e.movementX*sensitivity
      pitch=clamp(pitch+e.movementY*sensitivity,-.93,1.03)
    }
    if(mode==='inspect'&&drag){
      orbit+=e.movementX*.009
      elevation=clamp(elevation+e.movementY*.006,-.26,.795)
    }
    if(mode==='menu')pointer.set(e.clientX/innerWidth-.5,e.clientY/innerHeight-.5)
  })
  document.addEventListener('wheel',e=>{
    if(panel)return
    if(mode==='inspect')distance=clamp(distance+.009*e.deltaY,6.25,23)
    if(mode==='play')cycle(Math.sign(e.deltaY))
  },{passive:true})

  // Soft acquisition near the reticle, or an explicit persistent lock. Rank offscreen
  // targets by bearing so a reacquisition does not snap to a random spawn index.
  function closest(soft=false){
    let best=null,cost=Infinity
    for(const e of hostiles.list){
      if(e.dead)continue
      const v=tmp.copy(e.center).project(camera)
      const d=camera.position.distanceTo(e.center)
      const err=hypot(v.x*camera.aspect,v.y)
      if(soft&&(v.z>1||err>min(.72,.085+1.42*e.r/max(d,2))))continue
      const bearing=atan2(e.center.x-p.pos.x,p.pos.z-e.center.z)
      const score=(v.z>1?4+Math.abs(wrap(bearing-yaw)):err)+d*.0015
      if(score<cost){best=e;cost=score}
    }
    return best
  }
  function setLock(e){
    lock=e;locked=!!e
    if(e)audio.ui('lock')
  }
  function toggleLock(){setLock(locked?null:closest())}
  function cycle(step){
    const live=hostiles.list.filter(e=>!e.dead)
    if(!live.length)return
    setLock(lock?live[(live.indexOf(lock)+step+live.length)%live.length]:closest())
  }
  function cameraOffset(request){
    const x=cos(yaw),z=sin(yaw)
    if(Math.abs(x)>.001)request=min(request,(Math.sign(x)*60-p.pos.x)/x)
    if(Math.abs(z)>.001)request=min(request,((z>0?55:-74)-p.pos.z)/z)
    return request
  }
  function combatFov(){
    // Preserve enough horizontal view to see both the frame and target in
    // narrower windows, keeping the authored 56° perspective on widescreens.
    return min(94,360/PI*Math.atan(Math.tan(28*PI/180)*max(1,1.48/camera.aspect)))
  }
  function follow(dt){
    if(locked&&lock?.dead)setLock(closest())
    if(!locked){
      yaw+=(+keys.has('ArrowRight')-keys.has('ArrowLeft'))*dt*1.96
      pitch=clamp(pitch+(+keys.has('ArrowDown')-keys.has('ArrowUp'))*dt*1.42,-.93,1.03)
    }
    const bossDeath=state.bossDeath
    const target=locked?lock:bossDeath?state.boss:null
    const offset=cameraOffset(target?min(5.52,.76*p.pos.distanceTo(target.center)):5.35)
    const height=6.35
    if(target){
      const vec=tmp.subVectors(target.center,p.pos)
      const dist=max(.1,hypot(vec.x,vec.z))
      const bearing=atan2(vec.x,-vec.z)-asin(min(.85,offset/dist))
      yaw+=wrap(bearing-yaw)*(1-exp(-dt*10.6))
      pitch=damp(pitch,atan2(height-vec.y,max(3,Math.sqrt(max(1,dist*dist-offset*offset)))),10.6,dt)
    }
    yaw=wrap(yaw)
    const boost=p.dash/.3
    const angle=clamp(pitch,-.82,1.2)
    input.forward.set(sin(yaw),0,-cos(yaw));right.set(cos(yaw),0,sin(yaw))
    dir.copy(input.forward).multiplyScalar(cos(angle));dir.y=-sin(angle)
    // Compress the boom around scene cover, preserving the side offset while close to walls.
    staging.copy(p.pos).addScaledVector(right,cameraOffset(offset));staging.y+=height
    let extent=13.15+boost*2.35+min(5,bossDeath*2)
    if(dir.y>0)extent=min(extent,(staging.y-1.28)/dir.y)
    for(let i=1;i<=14;i++){
      const step=i/14*extent
      const ray=axis.copy(staging).addScaledVector(dir,-step)
      if(Math.abs(ray.x)>60||ray.z<-74||(ray.z>55&&(door<.7||Math.abs(ray.x)>9.4))||
        world.obstacles.some(o=>o.hp>0&&ray.y<o.h+.8&&hypot(ray.x-o.x,ray.z-o.z)<o.r+.88)){
        extent=max(1.5,step-.86);break
      }
    }
    armDist=extent<armDist?extent:damp(armDist,extent,7.2,dt)
    camera.position.copy(staging).addScaledVector(dir,-armDist)
    camera.rotation.set(-angle,-yaw,0,'YXZ')
    if(settings.shake){
      const power=state.shake
      camera.position.addScaledVector(right,(Math.random()-.5)*power*.38)
      camera.position.y+=(Math.random()-.5)*power*.29
      camera.rotateZ((Math.random()-.5)*power*.027)
    }
    camera.fov=damp(camera.fov,min(111,combatFov()+boost*15+(p.boost?3:0)+(13.15-armDist)*1.26),8.5,dt)
    camera.updateProjectionMatrix();camera.updateMatrixWorld()
    assist=lock||closest(true)
    combat.focusPoint(input.aim,camera.position,dir)
    input.target=assist
    input.move.copy(input.forward).multiplyScalar(+keys.has('KeyW')-keys.has('KeyS'))
      .addScaledVector(right,+keys.has('KeyD')-keys.has('KeyA')).normalize()
    input.jump=keys.has('Space')
    input.walk=keys.has('KeyC')
  }

  function shot(x,y,z,a,b,c,fov,pan=0){
    camera.position.set(x,y,z);camera.lookAt(a,b,c)
    camera.rotateY(pan);camera.fov=fov
    camera.updateProjectionMatrix()
  }
  function showroom(dt){
    const viewer=mode==='inspect'
    mouse.lerp(pointer,1-exp(-dt*4))
    const angle=viewer?orbit:.572+.042*sin(time*.205)+mouse.x*.061
    const length=viewer?distance:10.14+.129*sin(time*.36)
    const height=viewer?4.13+sin(elevation)*distance:4.79+.114*sin(time*.32)-mouse.y*.19
    const center=viewer?4.06+2.04*ease(13-distance,0,6):5.755
    const factor=min(1,camera.aspect/1.625)
    const fov=viewer?42:33
    const span=viewer?.092:.187
    const tight=1-ease(camera.aspect,.68,1.57)
    const pan=span*min(camera.aspect,2.26)/1.78+tight*(viewer?.019:.082)
    shot(-sin(angle)*length, max(1.12,height),86-cos(angle)*length,0,center,86,
      fov+max(0,1-factor)*15,camera.aspect<.68 ? .043 : pan)
    focus=length
    mech.pose(dt,time,p,PI,0,'menu')
  }
  function deployment(dt){
    const t=age
    door=ease(t,.56,3.82)
    exposure=ease(t,2.75,5.84)
    $('location').style.opacity=String(ease(t,.25,.81)*(1-ease(t,4.14,4.89)))
    if(t<1.81){
      // low rail dolly past the actuator and the cockpit
      shot(5.61-.51*t,1.144+t*.45,79.35,0,4.294+.91*t,86,44,.062)
      focus=8.2
    }else if(t<3.31){
      shot(-4.3+t*.71,5.19+.51*t,92.721+t*.35,0,5.21,83.5,42,-.12)
      focus=9.65
    }else{
      focus=100
      const u=clamp((t-3.31)/3.2,0,1)
      const dist=42*u*u*(2-u)
      const k=ease(t,3.31,6.51)
      p.pos.z=86-dist;p.vel.z=-13.125*(4*u-3*u*u)
      p.boost=t>4.4
      if(p.boost&&!introKick){audio.dash();combat.fx.ring(p.pos,9,.69);combat.fx.dust(p.pos,1.8);introKick=true}
      const camZ=p.pos.z+8.52+k*4.53
      shot(lerp(-6.35,6.18,k),lerp(2.71,7.49,k),camZ,lerp(0,5.34,k),lerp(4.17,6.35,k),p.pos.z,51+k*5+sin(k*PI)*9)
    }
    mech.pose(dt,time,p,PI,0,p.boost?'launch':'intro',combat)
    if(t>=6.51)start()
  }
  function bossEntrance(){
    const boss=state.boss,u=1-state.arrival/2.4
    const a=boss.yaw+.46-.53*u
    const d=27.6-6.39*u
    const lift=ease(u,0,.79)
    const x=boss.pos.x,z=boss.pos.z
    shot(x+sin(a)*d,2.41+3.76*u,z+cos(a)*d,x,8.8+2.27*lift,z,48-4*u,.11)
    focus=d
    hud.clear()
    $('combat').classList.add('arrival')
  }
  function pilot(dt){
    door=1-ease(age,.32,2.46)
    if(!state.arrival)follow(dt)
    mech.pose(dt,time,p,PI-yaw,pitch,'play',combat)
    combat.update(dt,input)
    input.dash=input.jumpPressed=false
    if(state.arrival>0){
      bossEntrance()
      return
    }
    if($('combat').classList.contains('arrival')){
      $('combat').classList.remove('arrival')
      const {x,z}=state.boss.pos
      yaw=atan2(x-p.pos.x,p.pos.z-z)-asin(min(.85,5.52/hypot(x-p.pos.x,z-p.pos.z)))
      pitch=0;focus=100;camera.fov=combatFov()
      follow(.01)
    }
    hud.draw(p,state,hostiles.list,yaw,lock,assist)
    if(state.result)end()
  }
  function end(){
    const ok=state.result==='victory'
    switchMode('end');audio.ui(state.result)
    $('outcome').innerHTML=ok?'Mission<br>complete':'Mission<br>failed'
    $('summary').innerHTML='<div><small>Time</small>'+duration(state.time)+'</div><div><small>Kills</small>'+state.kills+' / 10</div><div><small>Armor</small>'+Math.ceil(p.hp/10)+'%</div>'
    p.vel.set(0,0,0);p.firing=p.boost=false;p.dash=0
    if(!ok)combat.fx.explode(tmp.copy(p.pos).add(new V(0,4.5,0)),2.7)
  }
  function results(dt){
    const ok=state.result==='victory'
    const a=PI-yaw+.778+.135*sin(age*.32)
    if(ok){
      const dist=11.9
      shot(p.pos.x+sin(a)*dist,p.pos.y+3.88,p.pos.z+cos(a)*dist,p.pos.x,p.pos.y+4.92,p.pos.z,44,.199)
      focus=dist
      mech.pose(dt,time,p,PI-yaw,0,'end')
    }else{
      mech.j.Torso.rotation.x=damp(mech.j.Torso.rotation.x,.92,3,dt)
      mech.j.Pelvis.position.y=damp(mech.j.Pelvis.position.y,1.82,4,dt)
    }
  }
  function draw(dt){
    if(!panel){
      time+=dt;age+=dt
      if(mode!=='play')combat.ambient(dt,time)
      if(mode==='menu'||mode==='inspect')showroom(dt)
      else if(mode==='intro')deployment(dt)
      else if(mode==='play')pilot(dt)
      else results(dt)
      world.update(dt,time,door,mode,p.pos)
    }
    g.render(time,p.pos,exposure,focus)
  }
  function frame(now){
    const dt=min(.067,max(.001,(now-last)*.001))
    last=now
    if(!document.hidden){
      draw(dt)
      frames++;count++
      if(now-t0>650){
        fps=1000*count/(now-t0);avg=(now-t0)/count
        t0=now;count=0
        if(settings.stats){
          const info=renderer.info.render
          $('diagnostics').textContent=[
            'IRON FRONT   '+backend+'   '+mode.toUpperCase(),device,
            canvas.width+' × '+canvas.height+'    '+fps.toFixed(1)+' fps    '+avg.toFixed(1)+' ms',
            info.drawCalls+' draws    '+info.triangles.toLocaleString()+' triangles',
            g.high?'TRAA  /  GTAO  /  HDR':'FXAA  /  HDR',
            errors.length?errors.at(-1):'No runtime errors'
          ].join('\n')
        }
      }
    }
    requestAnimationFrame(frame)
  }
  // Compile the actual battle views and the reflection and effects variants
  // before leaving the loading screen. Discard all simulation changes afterwards.
  $('stage').textContent='Warming up the reactor'
  const tick=()=>new Promise(resolve=>requestAnimationFrame(resolve))
  await tick()
  home();draw(1/60)
  await tick()
  $('stage').textContent='Synchronizing targeting systems'
  start()
  input.fire=input.missile=true
  draw(1/60)
  combat.fx.explode(new V(0,2,18),1)
  draw(1/60)
  await renderer.backend.device?.queue.onSubmittedWorkDone()
  await tick()
  home();draw(1/60);draw(1/60)
  ready=true;body.dataset.mode=mode;last=t0=performance.now()
  requestAnimationFrame(frame)
}
