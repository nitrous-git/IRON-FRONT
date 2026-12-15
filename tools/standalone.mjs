// Turn the same production bundle into a double-clickable, offline HTML edition.
// Preserve the original Vite directory for hosting and HTTP caching.
import { readFile, writeFile, readdir } from 'node:fs/promises'
import { extname } from 'node:path'
const dist = new URL('../dist/', import.meta.url)
const text = name => readFile(new URL(name, dist), 'utf8')
const mimes = {'.glb':'model/gltf-binary','.png':'image/png','.svg':'image/svg+xml'}
const uri = async file => 'data:' + mimes[extname(file)] + ';base64,' + (await readFile(new URL(file, dist))).toString('base64')
let html = await text('index.html')
const entry = html.match(/<script type="module" [^>]*src="([^"]+)"><\/script>/)
const css = html.match(/<link rel="stylesheet" [^>]*href="([^"]+)">/)
const icon = html.match(/<link rel="icon" [^>]*href="([^"]+)">/)
let code = await text(entry[1])
for(const name of await readdir(dist)){
  if(!mimes[extname(name)])continue
  const pattern = JSON.stringify('./'+name)
  if(!code.includes(pattern))throw new Error('No static path for '+name)
  const data = await uri(name)
  code=code.replaceAll(pattern,()=>JSON.stringify(data))
}
const styles=await text(css[1])
const license=await text('THREE-LICENSE.txt')
html=html.replace(icon[1],await uri(icon[1]))
  .replace('<head>',() => '<head>\n<!-- three.js\n'+license+'-->')
  .replace(css[0],()=>'<style>'+styles+'</style>')
  .replace(entry[0],()=>'<script type="module">'+code.replace(/<\/script/gi,'<\\/script')+'</script>')
await writeFile(new URL('../IRON FRONT.html',import.meta.url),html)
console.log('Offline HTML built, '+(Buffer.byteLength(html)/1048576).toFixed(1)+' MiB')
