// Record only the rendered tab and the game's own master bus. Chrome runs in
// Playwright's temporary test profile. There is no screen or microphone access.
import { spawn } from 'node:child_process'
import { mkdtemp, writeFile, unlink, rmdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
const fps = 30
function encode(args, pipe=false) {
  const child = spawn(process.env.IRON_FFMPEG || 'ffmpeg',
    ['-nostdin','-hide_banner','-loglevel','error','-y', ...args],
    {windowsHide:true,stdio:[pipe?'pipe':'ignore','ignore','inherit']})
  const done = new Promise((resolve,reject)=>{
    child.on('error',reject)
    child.on('close',code => code===0 ? resolve() : reject(Error('FFmpeg exited with '+code)))
  })
  return { input:child.stdin, done }
}
export async function recorder(page,folder,viewport) {
  await page.addInitScript(()=>{
    const connect=AudioNode.prototype.connect
    AudioNode.prototype.connect=function(destination,...args){
      const value=connect.call(this,destination,...args)
      if(destination===this.context.destination && !window.finalMix){
        const sidechain=this.context.createMediaStreamDestination()
        connect.call(this,sidechain)
        const capture=new MediaRecorder(sidechain.stream,{
          mimeType:'audio/webm;codecs=opus', audioBitsPerSecond:192000
        })
        const clips=[]
        capture.ondataavailable=e=>clips.push(e.data)
        const start=Date.now()/1000
        capture.start()
        window.finalMix=()=>new Promise(resolve=>{
          capture.onstop=()=>{
            const data=new FileReader()
            data.onload=()=>resolve([start,data.result.split(',')[1]])
            data.readAsDataURL(new Blob(clips))
          }
          capture.stop()
        })
      }
      return value
    }
  })
  return async()=>{
    const dir=await mkdtemp(join(tmpdir(),'iron-front-'))
    const silent=join(dir,'picture.mp4'), audio=join(dir,'mix.webm')
    const movie=encode(['-f','image2pipe','-framerate',String(fps),'-vcodec','mjpeg','-i','pipe:0',
      '-c:v','libx264','-preset','veryfast','-crf','19','-maxrate','13M','-bufsize','18M','-threads','6',
      '-vf','scale=in_range=full:out_range=tv:out_color_matrix=bt709,format=yuv420p',
      '-colorspace','bt709','-color_primaries','bt709','-color_trc','bt709',silent],true)
    const session=await page.context().newCDPSession(page)
    let start=0,count=0,unique=0,previous
    session.on('Page.screencastFrame',({data,metadata,sessionId})=>{
      session.send('Page.screencastFrameAck',{sessionId}).catch(()=>{})
      const time=metadata.timestamp||Date.now()/1000
      if(!start)start=time
      const frame=Math.round((time-start)*fps)
      if(frame<count || frame>fps*240)return
      while(count<frame && previous){movie.input.write(previous);count++}
      previous=Buffer.from(data,'base64')
      movie.input.write(previous)
      count++;unique++
    })
    await session.send('Page.startScreencast',{format:'jpeg',quality:92,
      maxWidth:viewport.width,maxHeight:viewport.height,everyNthFrame:1})
    return async()=>{
      const mix=await page.evaluate(()=>window.finalMix?.())
      await session.send('Page.stopScreencast')
      await session.detach()
      movie.input.end()
      await movie.done
      if(!mix)throw Error('Missing in-game audio')
      const [soundStart,base64]=mix
      await writeFile(audio,Buffer.from(base64,'base64'))
      const offset=(soundStart-start).toFixed(3)
      console.log('Recording:',unique,'unique frames of',count, 'audio offset',offset)
      if(Math.abs(offset)>40)throw Error('Unexpected time base')
      await encode(['-i',silent,'-itsoffset',offset,'-i',audio,'-map','0:v:0','-map','1:a:0',
        '-c:v','copy','-c:a','aac','-b:a','192k','-af','apad','-shortest','-movflags','+faststart',
        join(folder,'Iron-Front.mp4')]).done
      await unlink(audio)
      await unlink(silent)
      await rmdir(dir)
    }
  }
}
