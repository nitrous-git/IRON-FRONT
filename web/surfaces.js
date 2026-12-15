import * as T from 'three/webgpu'
import {texture, vec2, vec3, mix, smoothstep, normalMap, positionWorld, cameraPosition, reflector, screenUV} from 'three/tsl'

export function randomSeries(seed) {
  return () => ((seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296)
}

export function canvasTexture(width, height, draw, srgb=true) {
  const c=document.createElement('canvas')
  c.width=width;c.height=height
  draw(c.getContext('2d'),width,height)
  const tex=new T.CanvasTexture(c)
  if(srgb)tex.colorSpace=T.SRGBColorSpace
  tex.wrapS=tex.wrapT=T.RepeatWrapping
  tex.anisotropy=4
  return tex
}

// Periodic octave synthesis. R = sandblasting and dirt, G = chips, B = puddles and cloud density.
export function surfaceAtlas() {
  const n=1024, rand=randomSeries(8729)
  const values=new Float32Array(n*n), fine=new Float32Array(n*n)
  const fade=a=>a*a*(3-2*a)
  for(let m=4;m<=n;m*=2){
    const g=Float32Array.from({length:m*m},()=>rand()-.5)
    const weight=(4/m)**.36, grain=(m/n)**.19
    const scale=m/n
    for(let y=0;y<n;y++){
      const j=~~(y*scale),f=fade(y*scale-j),row=j*m,next=((j+1)%m)*m
      for(let x=0;x<n;x++){
        const i=~~(x*scale),t=fade(x*scale-i),r=(i+1)%m
        const v=(g[row+i]*(1-t)+g[row+r]*t)*(1-f)+(g[next+i]*(1-t)+g[next+r]*t)*f
        values[y*n+x]+=v*weight
        fine[y*n+x]+=v*grain
      }
    }
  }
  return canvasTexture(n,n,c=>{
    const img=c.createImageData(n,n),data=img.data
    for(let i=0;i<n*n;i++){
      data[i*4]=138+fine[i]*74+values[i]*46
      data[i*4+1]=Math.max(0,(fine[i]+values[i]*.36-1.04)*620)
      data[i*4+2]=135+values[i]*136+fine[i]*14
      data[i*4+3]=255
    }
    c.putImageData(img,0,0)
    for(let i=0;i<2500;i++){
      const x=rand()*n,y=rand()*n,a=rand()*6.283,len=3+rand()**6*99
      c.strokeStyle='rgba(210,255,119,'+(.22+rand()*.76)+')'
      c.lineWidth=rand()**3*1.42+.23
      c.beginPath();c.moveTo(x,y)
      c.lineTo(x+Math.cos(a)*len,y+Math.sin(a)*len);c.stroke()
    }
  },false)
}

function tarmac() {
  const rand=randomSeries(42)
  return canvasTexture(2048,2048,c=>{
    const fill=(x,y,w,h,col)=>{c.fillStyle=col;c.fillRect(x,y,w,h)}
    fill(0,0,2048,2048,'#31383c')
    for(let x=0;x<2048;x+=512)for(let y=0;y<2048;y+=512){
      fill(x,y,512,512,'#1d2120');fill(x+4,y+4,507,507,'#747775')
      const gray=Math.floor(75+rand()*21)
      fill(x+6,y+6,502,502,'rgb('+gray+','+(gray+3)+','+(gray+4)+')')
      for(let i=0;i<2;i++)for(let j=0;j<2;j++){
        const a=x+25+461*i,b=y+25+461*j
        fill(a-6,b-5,12,10,'#33322f');fill(a-4,b-3,6,4,'#171817')
      }
      // spider fractures and tar
      for(let j=0;j<4;j++){
        let a=x+rand()*490,b=y+rand()*490,d=rand()*6.28
        c.beginPath();c.moveTo(a,b)
        for(let i=0;i<12;i++){
          d+=rand()-.5
          a+=Math.cos(d)*rand()*20;b+=Math.sin(d)*rand()*20
          c.lineTo(a,b)
        }
        c.strokeStyle='#1b1b1b66';c.lineWidth=rand()*3;c.stroke()
      }
    }
    for(let i=0;i<450;i++){
      const x=rand()*2048,y=rand()*2048
      const g=c.createRadialGradient(x,y,0,x,y,rand()*138+4)
      g.addColorStop(0,'rgba(17,15,13,'+(rand()*.51)+')');g.addColorStop(1,'rgba(21,21,26,0)')
      fill(x-144,y-144,288,288,g)
    }
    for(const x of [254,1770]){
      fill(x,0,24,2048,'#bb7725');fill(x+32,0,6,2048,'#ccc09d')
      for(let j=0;j<2048;j+=256)fill(x+44,j,12,161,'#b99a69')
      const t=x<500?x-102:x+125
      fill(t-8,0,61,2048,'#353638');fill(t,0,47,2048,'#16191a')
      for(let j=0;j<2048;j+=12)fill(t,j,47,6,'#424545')
    }
    for(let j=0;j<2048;j+=512){
      fill(1012,j+38,24,295,'#b6ab89')
      for(let k=0;k<4;k++)fill(421+k*41,j+24,22,7,'#b9b592')
    }
  })
}

export function makeApron(scene,atlas,high) {
  const mat=new T.MeshStandardNodeMaterial()
  const p=positionWorld.xz
  const base=texture(tarmac(),p.div(40).add(.5))
  const weather=texture(atlas,p.div(vec2(25,17)))
  const grit=texture(atlas,p.div(6))
  const micro=texture(atlas,p.div(vec2(.88,1.49)))
  const pool=smoothstep(.51,.71,weather.b.add(grit.b.mul(.16)))
  const wear=grit.r.mul(.74).add(weather.r.mul(.42)).add(micro.r.mul(.27))
  mat.colorNode=mix(base.rgb,vec3(.063,.065,.066),smoothstep(.73,.91,grit.r)).mul(wear).mul(mix(.74,.36,pool))
  mat.roughnessNode=mix(grit.r.mul(.31).add(.5),micro.r.mul(.12).add(.215),pool)
  mat.metalnessNode=mix(.09,.24,pool)
  const slope=vec2(grit.r, micro.r).sub(.51).mul(mix(.49,.053,pool))
  mat.normalNode=normalMap(vec3(slope.add(.5),1))
  const ground=new T.Mesh(new T.PlaneGeometry(480,480),mat)
  // A second, lower-resolution camera mirrors the actual skyline and combat into pooled water.
  if(high){
    const reflection=reflector({resolutionScale:.38,bounces:false,samples:0})
    const fresnel=cameraPosition.sub(positionWorld).normalize().y.oneMinus().clamp().pow(3)
    const ripple=vec2(micro.r,grit.r).sub(.53).mul(vec2(.011,.038))
    reflection.uvNode=screenUV.flipX().add(ripple)
    mat.emissiveNode=reflection.rgb.mul(fresnel.mul(.51).add(.136)).mul(pool)
    ground.add(reflection.target)
  }
  ground.rotation.x=-Math.PI/2
  ground.position.set(0,-.025,-122)
  ground.receiveShadow=true
  scene.add(ground)
  return ground
}

export function softMap(star=false) {
  return canvasTexture(128,128,c=>{
    const rad=c.createRadialGradient(64,64,0,64,64,64)
    for(const [i,t] of (star?[[0,1],[.07,.8],[.21,.3],[.5,.08],[1,0]]:[[0,1],[.32,.8],[1,0]])){
      rad.addColorStop(i,'rgba(255,255,255,'+t+')')
    }
    c.fillStyle=rad;c.fillRect(0,0,128,128)
  })
}

export function contactShadow(scene,map,width) {
  const mesh=new T.Mesh(new T.PlaneGeometry(width,width),new T.MeshBasicMaterial({map,transparent:true,opacity:.86,depthWrite:false,color:0x030405,polygonOffset:true,polygonOffsetFactor:-1}))
  mesh.rotation.x=-Math.PI/2
  scene.add(mesh)
  return mesh
}
