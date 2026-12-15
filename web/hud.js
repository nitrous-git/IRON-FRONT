import {Vector3, MathUtils} from 'three/webgpu'

const {PI,sin,cos,atan2,min,max,round,hypot,abs}=Math
const $=id=>document.getElementById(id)
const tau=PI*2,ice='#80f4ff',white='#fdfaf0',orange='#ff8151'
const clamp=MathUtils.clamp
function text(id,t){const n=$(id);if(n.textContent!==t)n.textContent=t}
function bar(id,f){$(id).style.transform='scaleX('+clamp(f,0,1)+')'}
const names={drone:'WASP',walker:'WARDEN',turret:'SENTRY',boss:'CERBERUS'}
export function duration(t){
  return Math.floor(t/60).toString().padStart(2,'0')+':'+Math.floor(t%60).toString().padStart(2,'0')
}
export function createHud(camera){
  const canvas=$('telemetry'),c=canvas.getContext('2d')
  let w,h,scale,dpr
  function fit(){
    dpr=Math.min(devicePixelRatio,2)
    w=innerWidth;h=innerHeight;scale=clamp(h/850,.72,1.8)
    canvas.width=w*dpr;canvas.height=h*dpr;c.scale(dpr,dpr)
    c.textAlign='center';c.textBaseline='middle';c.lineJoin='round'
    c.shadowBlur=2*dpr;c.shadowColor='#000d';c.shadowOffsetY=1
  }
  fit();addEventListener('resize',fit)
  function line(x,y,X,Y){c.moveTo(x,y);c.lineTo(X,Y)}
  function arc(x,y,r,a,b){c.moveTo(x+r*cos(a),y+r*sin(a));c.arc(x,y,r,a,b)}
  function arrow(x,y,angle,color){
    c.save()
    c.translate(x,y);c.rotate(angle)
    c.fillStyle=color;c.beginPath()
    c.moveTo(10,0);c.lineTo(-5,6);c.lineTo(-1,0);c.lineTo(-5,-6)
    c.fill();c.restore()
  }
  function bearing(yaw,p,hostiles){
    const n=w/2,m=h*.051,mag=min(scale*4.46,w/218)
    c.strokeStyle='#e6f1ffcc'
    c.font='bold '+round(12*scale)+'px Consolas, monospace'
    c.lineWidth=1.3;c.beginPath()
    const heading=yaw*180/PI
    for(let i=Math.ceil((heading-48)/5)*5;i<=heading+48;i+=5){
      const x=n+(i-heading)*mag
      line(x,m-4,x,m+(i%15?0:5))
      if(i%30===0){
        const deg=(i%360+360)%360
        c.fillStyle=deg%90===0?white:'#e6f1ffbc'
        c.fillText(deg%90===0?'NESW'[deg/90]:deg,x,m-14*scale)
      }
    }
    c.stroke()
    arrow(n,m+13*scale,-PI/2,orange)
    for(const e of hostiles){
      if(e.dead)continue
      const a=atan2(e.center.x-p.pos.x,p.pos.z-e.center.z)-yaw
      const dx=atan2(sin(a),cos(a))*180/PI
      if(abs(dx)<48){
        c.fillStyle=orange
        c.fillRect(n+dx*mag-2,m-4,4,7)
      }
    }
  }
  function reticle(p,s,assist){
    const x=w/2,y=h/2,r=scale*(24+p.recoil*6)
    c.lineWidth=2*scale;c.strokeStyle=assist?ice:white
    c.beginPath()
    for(let i=0;i<4;i++){
      const a=i*PI/2
      arc(x,y,r,a-.35,a+.35)
      line(x+cos(a)*r*.55,y+sin(a)*r*.55,x+cos(a)*r*.79,y+sin(a)*r*.79)
    }
    c.stroke();c.fillStyle=white;c.fillRect(x-1.5,y-1.5,3,3)
    c.beginPath();c.strokeStyle=p.overheated?'#ff4324':'#ffaa59'
    arc(x,y,r+4,PI*.235,PI*(.235+.53*p.heat))
    c.stroke()
    if(p.overheated){c.font='bold 12px Consolas';c.fillStyle='#ff8b63';c.fillText('VENTING',x,y+53*scale)}
    if(s.hitMarker>0||s.killMarker>0){
      c.strokeStyle=s.killMarker>0?'#ff7443':'#fffffc'
      c.lineWidth=s.killMarker?3:2
      c.beginPath()
      for(let i=0;i<4;i++){
        const a=PI*(i+.5)/2
        const len=12+s.killMarker*16+s.hitMarker*5
        line(x+cos(a)*6,y+sin(a)*6,x+cos(a)*len,y+sin(a)*len)
      }
      c.stroke()
    }
  }
  const tmp=new Vector3()
  function draw(p,s,hostiles,yaw,lock,assist){
    text('hp',p.hp);bar('armor',p.hp/1000);bar('energy',p.energy)
    $('armor').style.background=p.hp<300?'#ff5730':''
    text('boost',p.dash?'QUICK BOOST':!p.grounded?'ALT '+round(p.pos.y)+' M':p.energy<.26?'CHARGING':round(100*p.energy)+'%')
    text('temperature',p.overheated?'VENT':round(100*p.heat)+'%')
    bar('heat',p.heat);bar('missiles',1-p.missileCD/5)
    text('rearm',p.missileCD>0?p.missileCD.toFixed(1)+' S':'06')
    text('wave','SECTOR  0'+s.wave+'  /  03')
    text('goal',s.bossDeath?'Area secured':s.respite?'Armor restored':s.wave===3?'Destroy Cerberus':'Eliminate hostiles  ·  '+s.remaining)
    $('boss').hidden=!s.boss||s.bossDeath>0
    if(s.boss){
      bar('bossbar',s.boss.hp/s.boss.maxHp)
      text('phase',s.bossPhase===1?'PHASE 01':'OVERDRIVE')
    }
    text('notice',s.notice)
    $('alert').style.opacity=Math.max(p.hit,p.hp<221?.24+.185*sin(s.time*4):0)
    $('tips').style.opacity=s.time<12?1:0
    c.clearRect(0,0,w,h)
    bearing(yaw,p,hostiles)
    if(s.bossDeath>0)return
    for(const e of hostiles){
      if(e.dead)continue
      const pos=tmp.copy(e.center).project(camera)
      const x=(pos.x+1)*w*.5,y=(1-pos.y)*h*.5
      const dist=e.center.distanceTo(camera.position),active=e===lock
      const selected=active||assist===e
      const isBoss=e.kind==='boss'
      const a=atan2(e.center.x-p.pos.x,p.pos.z-e.center.z)-yaw
      if(pos.z>1||x<24||x>w-24||y<40||y>h-36){
        const ang=atan2(-cos(a),sin(a))
        arrow(w/2+cos(ang)*w*.44,h*.5+sin(ang)*h*.336,ang,active?ice:orange)
        continue
      }
      const size=clamp(e.r*h/(2*dist*Math.tan(camera.fov*PI/360)),15*scale,h*.25)
      c.lineWidth=1.55*scale
      const tint=active?ice:orange
      const labelY=max(27,y-size-14*scale)
      if(selected){
        const r=max(size*1.13,32*scale)
        c.strokeStyle=tint;c.beginPath()
        for(let i=0;i<4;i++){
          const angle=(i+.5)*PI/2
          arc(x,y,r,angle-.29,angle+.29)
        }
        c.stroke()
        c.font='bold '+round(13*scale)+'px Consolas,monospace'
        c.fillStyle=active?ice:white
        c.fillText((active?'LOCK  /  ':'')+names[e.kind]+'   '+round(p.pos.distanceTo(e.center))+' M',x,labelY-13*scale)
      }else{
        c.beginPath();c.strokeStyle=orange
        c.moveTo(x-5,labelY-10);c.lineTo(x,labelY-5);c.lineTo(x+5,labelY-10);c.stroke()
      }
      if(!isBoss){
        const width=(selected?73:44)*scale
        c.fillStyle='#010507c9';c.fillRect(x-width/2-1,labelY-1,width+2,5)
        c.fillStyle=tint;c.fillRect(x-width/2,labelY,width*max(0,e.hp/e.maxHp),3)
      }
    }
    if(s.lastThreat&&p.hit>.14){
      const d=s.lastThreat
      const a=atan2(d.x-p.pos.x,p.pos.z-d.z)-yaw-PI*.5
      c.lineWidth=4;c.strokeStyle='#ff5026';c.globalAlpha=p.hit
      c.beginPath();arc(w/2,h/2,h*.204,a-.423,a+.423);c.stroke();c.globalAlpha=1
    }
    reticle(p,s,assist)
    // Navigation scope. World units remain fixed as the chassis rotates.
    const r=min(55*scale,w*.069),x=w*.92,y=h*.139
    c.save();c.translate(x,y)
    c.fillStyle='#09121863';c.strokeStyle='#f7fbff80';c.lineWidth=1
    c.beginPath();c.arc(0,0,r,0,tau);c.fill();c.stroke()
    c.strokeStyle='#f7fbff40';c.beginPath();arc(0,0,r*.55,0,tau)
    line(0,0,-r*.65,-r*.758);line(0,0,r*.65,-r*.758);c.stroke()
    const headingX=cos(yaw),headingZ=sin(yaw)
    for(const e of hostiles){
      if(e.dead)continue
      const dx=e.center.x-p.pos.x,dz=e.center.z-p.pos.z,k=(r-5)/max(65,hypot(dx,dz))
      const px=(dx*headingX+dz*headingZ)*k,py=(dz*headingX-dx*headingZ)*k
      c.beginPath();c.fillStyle=e===lock?ice:orange
      c.arc(px,py,(e.kind==='boss'?6:3)*scale,0,tau);c.fill()
    }
    arrow(0,0,-PI/2,white);c.restore()
  }
  return {draw,clear(){c.clearRect(0,0,w,h)}}
}
