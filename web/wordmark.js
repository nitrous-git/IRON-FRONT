import {randomSeries} from './surfaces.js'

// Hand-drawn title type in a 100-unit cap grid, cut from one weathered stencil.
export function drawMark() {
  const c=document.querySelector('#wordmark').getContext('2d')
  const letters={
    I:[28,'M0 0H28V100H0Z'],
    R:[70,'M0 0H56L69 13V53L58 63L71 100H43L32 66H27V100H0ZM27 21V46H42V21Z'],
    O:[70,'M0 13L13 0H57L70 13V87L57 100H13L0 87ZM27 22V78H43V22Z'],
    N:[73,'M0 0H25L48 48V0H73V100H48L25 53V100H0Z'],
    F:[60,'M0 0H60V24H27V43H54V66H27V100H0Z'],
    T:[68,'M0 0H68V24H48V100H20V24H0Z']
  }
  c.save()
  c.scale(1800/383,1060/207)
  c.transform(1,0,-.053,1,11,0)
  function line(text,y,scale) {
    c.save();c.translate(0,y);c.scale(scale,1)
    c.fillStyle='#f3f2e9'
    for(const key of text){
      const [width,d]=letters[key]
      c.fill(new Path2D(d),'evenodd')
      if(key==='O')c.clearRect(33.8,-1,2.4,102)
      if(key==='R')c.clearRect(26,-1,2.1,68)
      c.translate(width+7,0)
    }
    c.restore()
  }
  line('IRON',0,1.065)
  line('FRONT',107,1)
  c.fillStyle='#ff5e20'
  for(let i=0;i<3;i++){
    const x=284+i*21
    c.beginPath();c.moveTo(x+30,0);c.lineTo(x+45,0);c.lineTo(x+15,100);c.lineTo(x,100);c.fill()
  }
  c.restore()
  const rand=randomSeries(7)
  c.globalCompositeOperation='destination-out'
  for(let i=0;i<73000;i++){
    const x=rand()*1800,y=rand()*1060
    const dust=rand()**6
    c.globalAlpha=rand()*.81
    c.fillRect(x,y,rand()*2.3+dust*rand()*7,rand()*1.9+dust*3)
  }
  for(let i=0;i<400;i++){
    const x=rand()*1800,y=rand()*1060
    c.strokeStyle='#000';c.lineWidth=.46+rand()*1.36
    c.beginPath();c.moveTo(x,y);c.lineTo(x+(rand()-.5)*75,y+rand()**3*29);c.stroke()
  }
  c.globalAlpha=1;c.globalCompositeOperation='source-over'
}
